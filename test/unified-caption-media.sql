-- Exercises the real shared RPCs and rolls back every test row.
begin;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles
  where is_superadmin and role='admin'
  and private.caption_draft_daily_usage(profiles.user_id)<7
  order by created_at limit 1),true);
set local role authenticated;
do $$
declare photo text; options text[]; first_draft uuid; repeated uuid; another uuid;
  published uuid; duplicate_published uuid; another_published uuid; marker text:=gen_random_uuid()::text;
begin
  if auth.uid() is null or not public.prompt_studio_is_superadmin() then raise exception 'Need an existing superadmin with caption allowance'; end if;
  select name into photo from storage.objects where bucket_id='caption-images'
    and metadata->>'mimetype' in ('image/png','image/jpeg','image/webp')
    and (metadata->>'size')::bigint between 1 and 3145728 limit 1;
  if photo is null then raise exception 'Need one existing caption photo for the rollback test'; end if;
  options:=array(select marker||' caption '||n from generate_series(1,9)n);
  first_draft:=public.save_caption_draft(photo,'Rollback test','test-model','mixed',options);
  repeated:=public.save_caption_draft(photo,'Repeated request','test-model','mixed',options);
  if first_draft is distinct from repeated then raise exception 'Identical caption options created another draft'; end if;
  perform public.link_prompt_chain_caption_media('aaaaaaaa-1111-4111-8111-111111111111','Rollback chain',1,first_draft);
  perform public.link_prompt_chain_caption_media('aaaaaaaa-1111-4111-8111-111111111111','Rollback chain',1,first_draft);
  if (select count(*) from public.prompt_chain_caption_media where caption_draft_id=first_draft)<>1 then raise exception 'Repeated chain association duplicated media'; end if;
  published:=public.publish_caption_choice(first_draft,0);
  if public.publish_caption_choice(first_draft,0) is distinct from published then raise exception 'Repeated publishing created another media record'; end if;
  duplicate_published:=public.admin_create_image_generation(auth.uid(),options[1],'Rollback test','dry','test-model','Rollback test',photo);
  if duplicate_published is distinct from published then raise exception 'Admin and personal publishing did not reuse the same media record'; end if;
  options[1]:=marker||' a different caption';
  another:=public.save_caption_draft(photo,'Another result','test-model','mixed',options);
  if another=first_draft then raise exception 'Different captions must be kept for the same image'; end if;
  another_published:=public.publish_caption_choice(another,0);
  if another_published=published then raise exception 'A different published caption was incorrectly merged'; end if;
  if exists(select 1 from public.caption_drafts where id in (first_draft,another)) then raise exception 'Published draft options were retained'; end if;
  options:=array(select marker||' caption '||n from generate_series(1,9)n);
  first_draft:=public.save_caption_draft(photo,'Pending duplicate target','test-model','mixed',options);
  options[1]:=marker||' pending different caption';
  another:=public.save_caption_draft(photo,'Pending duplicate edit','test-model','mixed',options);
  perform set_config('test.edit_draft',another::text,true);
  perform set_config('test.edit_published',another_published::text,true);
  perform set_config('test.caption_marker',marker,true);
  perform public.record_caption_chain_run('prompt_studio','completed',1,
    jsonb_build_array(jsonb_build_object('index',1,'position',1,'title','Rollback test',
      'model','test-model','modelName','Test','provider','gemini','includeImage',true,
      'status','completed','response','Saved response','durationMs',1)),null);
  perform set_config('test.media_draft_id',first_draft::text,true);
end; $$;
reset role;
-- Existing admin edit RPCs run with their owner's database privileges.
-- Exercise the trigger as that owner without widening authenticated grants.
do $$ begin
  begin
    update public.caption_drafts set captions=array(select current_setting('test.caption_marker')||' caption '||n from generate_series(1,9)n) where id=current_setting('test.edit_draft')::uuid;
    raise exception 'Editing created duplicate caption options'; exception when unique_violation then null;
  end;
  begin
    update public.ai_generations set caption=current_setting('test.caption_marker')||' caption 1' where id=current_setting('test.edit_published')::uuid;
    raise exception 'Editing created a duplicate published caption'; exception when unique_violation then null;
  end;
end; $$;
-- A legacy admin keeps app history access while Studio responses require the flag.
update public.profiles set is_superadmin=false where user_id=auth.uid();
set local role authenticated;
do $$ begin
  if not public.is_admin() then raise exception 'Legacy admin authorization changed'; end if;
  if exists(select 1 from public.ai_caption_chain_runs where surface='prompt_studio') then raise exception 'Legacy admin without the flag read Studio responses'; end if;
end; $$;
reset role;
select set_config('test.regular_id',(select user_id::text from public.profiles where not is_superadmin and role='user' order by created_at limit 1),true);
select set_config('request.jwt.claim.sub',current_setting('test.regular_id'),true);
set local role authenticated;
do $$ begin
  if exists(select 1 from public.caption_drafts where id=current_setting('test.media_draft_id')::uuid) then raise exception 'Another user can see a private draft'; end if;
  if exists(select 1 from public.prompt_chain_caption_media) then raise exception 'A regular user can see Studio caption associations'; end if;
  begin perform public.link_prompt_chain_caption_media('aaaaaaaa-1111-4111-8111-111111111111','Denied',1,current_setting('test.media_draft_id')::uuid);
    raise exception 'A regular user linked Studio media'; exception when insufficient_privilege then null; end;
  begin perform public.record_caption_chain_run('prompt_studio','completed',1,'[]'::jsonb,null);
    raise exception 'A regular user recorded a Studio run'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
-- Flag-only access must work without changing the legacy admin role.
update public.profiles set is_superadmin=true where user_id=current_setting('test.regular_id')::uuid;
set local role authenticated;
do $$ begin
  if public.is_admin() then raise exception 'The legacy role was changed'; end if;
  if not exists(select 1 from public.caption_drafts where id=current_setting('test.media_draft_id')::uuid) then raise exception 'Flag-only superadmin cannot browse shared caption media'; end if;
  if not exists(select 1 from public.ai_caption_chain_runs where surface='prompt_studio') then raise exception 'Flag-only superadmin cannot read Studio responses'; end if;
end; $$;
reset role;
set local role anon;
do $$ begin
  begin perform public.save_caption_draft('invalid','invalid','invalid','mixed',array['invalid']);
    raise exception 'Anonymous draft save allowed'; exception when insufficient_privilege then null; end;
end; $$;
rollback;
select 'PASS: shared draft format, repeat-save/publish idempotence, cross-app duplicate prevention, different captions retained, flag-only access and regular/anonymous denial' as result;

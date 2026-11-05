-- All fixtures and permission changes are rolled back; no image files change.
begin;
select set_config('draft_test.admin',(select user_id::text from public.profiles where is_superadmin limit 1),true);
select set_config('draft_test.owner',(select user_id::text from public.profiles p where not is_superadmin and role='user'
  and private.caption_draft_daily_usage(p.user_id)<7 limit 1),true);
select set_config('draft_test.photo',(select image_path from public.ai_generations where image_path is not null limit 1),true);
select set_config('draft_test.replacement',(select name from storage.objects where bucket_id='caption-images' and name<>current_setting('draft_test.photo')
  and metadata->>'mimetype' in ('image/png','image/jpeg','image/webp') and (metadata->>'size')::bigint between 1 and 3145728 limit 1),true);
select set_config('draft_test.marker',gen_random_uuid()::text,true);
select set_config('request.jwt.claim.sub',current_setting('draft_test.owner'),true);
set local role authenticated;
do $$ declare id uuid; duplicate uuid; other uuid; published uuid; options text[]; begin
  options:=array(select current_setting('draft_test.marker')||' option '||n from generate_series(1,9)n);
  id:=public.save_caption_draft(current_setting('draft_test.photo'),'Original prompt','test-model','mixed',options);
  duplicate:=public.save_caption_draft(current_setting('draft_test.photo'),'Original prompt','test-model','mixed',options);
  if id<>duplicate then raise exception 'Creating identical drafts duplicated a row'; end if;
  options[1]:=current_setting('draft_test.marker')||' another option';
  other:=public.save_caption_draft(current_setting('draft_test.replacement'),'Another draft','test-model','mixed',options);
  published:=public.publish_caption_choice(other,0);
  options[1]:=current_setting('draft_test.marker')||' duplicate target';
  other:=public.save_caption_draft(current_setting('draft_test.replacement'),'Pending target','test-model','mixed',options);
  perform set_config('draft_test.id',id::text,true);
  perform set_config('draft_test.other',other::text,true);
  perform set_config('draft_test.published',published::text,true);
  begin perform public.studio_update_caption_draft(id,2,options,'mixed','Denied','Manual',null);
    raise exception 'An ordinary user edited a Studio draft'; exception when insufficient_privilege then null; end;
  begin perform public.studio_delete_caption_draft(id,2);
    raise exception 'An ordinary user deleted a Studio draft'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
-- Flag-only access must work independently of the legacy admin role.
update public.profiles set role='user' where user_id=current_setting('draft_test.admin')::uuid;
select set_config('request.jwt.claim.sub',current_setting('draft_test.admin'),true);
set local role authenticated;
do $$ declare draft public.caption_drafts%rowtype; options text[]; expected integer; begin
  if public.is_admin() or not public.prompt_studio_is_superadmin() then raise exception 'Flag-only setup failed'; end if;
  select * into draft from public.caption_drafts where id=current_setting('draft_test.id')::uuid;
  if draft.id is null or draft.edit_revision<>1 then raise exception 'Read or publication revision failed'; end if;
  options:=draft.captions; options[2]:=current_setting('draft_test.marker')||' edited option';
  perform public.studio_update_caption_draft(draft.id,draft.edit_revision,options,'mixed','Edited prompt','Manual',current_setting('draft_test.replacement'));
  expected:=draft.edit_revision+1;
  select * into draft from public.caption_drafts where id=draft.id;
  if draft.edit_revision<>expected or draft.user_id<>current_setting('draft_test.owner')::uuid
    or draft.image_path<>current_setting('draft_test.replacement') or draft.prompt<>'Edited prompt'
    or draft.model<>'Manual' or draft.captions<>options then raise exception 'Draft update fields or ownership failed'; end if;
  if draft.published_generation_id is not null then raise exception 'Editing published a draft'; end if;
  if (select caption from public.ai_generations where id=current_setting('draft_test.published')::uuid)<>current_setting('draft_test.marker')||' another option' then raise exception 'Editing changed the published caption'; end if;
  begin perform public.studio_update_caption_draft(draft.id,expected-1,options,'mixed','Stale','Manual',null);
    raise exception 'A stale edit overwrote the draft'; exception when serialization_failure then null; end;
  begin perform public.studio_delete_caption_draft(draft.id,expected-1);
    raise exception 'A stale delete removed the draft'; exception when serialization_failure then null; end;
  select captions into options from public.caption_drafts where id=current_setting('draft_test.other')::uuid;
  begin perform public.studio_update_caption_draft(draft.id,expected,options,'mixed','Duplicate','Manual',null);
    raise exception 'An edit created duplicate media'; exception when unique_violation then null; end;
  begin perform public.studio_update_caption_draft(draft.id,expected,array['a','b','c'],'dry','Wrong count','Manual',null);
    raise exception 'An edit changed the option count'; exception when invalid_parameter_value then null; end;
  begin perform public.studio_update_caption_draft(draft.id,expected,draft.captions,'mixed','Missing image','Manual','missing.png');
    raise exception 'An invalid image was accepted'; exception when invalid_parameter_value then null; end;
  if not public.studio_delete_caption_draft(draft.id,expected) then raise exception 'Delete failed'; end if;
  if exists(select 1 from public.caption_drafts where id=draft.id) then raise exception 'Deleted draft still visible'; end if;
  if not exists(select 1 from public.ai_generations where id=current_setting('draft_test.published')::uuid)
    or not exists(select 1 from storage.objects where bucket_id='caption-images' and name=current_setting('draft_test.replacement')) then raise exception 'Deleting removed a published caption or shared photo'; end if;
  if public.studio_delete_caption_draft(draft.id,expected) then raise exception 'Missing draft deletion reported success'; end if;
end; $$;
reset role;
set local role anon;
do $$ begin
  begin perform public.studio_delete_caption_draft(gen_random_uuid(),1); raise exception 'Anonymous delete allowed'; exception when insufficient_privilege then null; end;
  begin perform public.studio_update_caption_draft(gen_random_uuid(),1,array['a','b','c'],'dry','Denied','Manual',null); raise exception 'Anonymous update allowed'; exception when insufficient_privilege then null; end;
end; $$;
rollback;
select 'PASS: draft CRUD, flag-only cross-owner editing, stale/duplicate denial, published caption and image preservation, ordinary-user and anonymous denial' as result;

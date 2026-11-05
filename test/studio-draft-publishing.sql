-- Real RPC checks with existing image bytes; all fixtures are rolled back.
begin;
select set_config('publish_test.admin',(select user_id::text from public.profiles where is_superadmin limit 1),true);
select set_config('publish_test.owner',(select user_id::text from public.profiles p where not is_superadmin and role='user'
  and (select count(*) from public.caption_drafts d where d.user_id=p.user_id and d.created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')<7 limit 1),true);
select set_config('publish_test.photo',(select image_path from public.ai_generations where image_path is not null limit 1),true);
select set_config('publish_test.marker',gen_random_uuid()::text,true);
select set_config('request.jwt.claim.sub',current_setting('publish_test.owner'),true);
set local role authenticated;
do $$ declare options text[]; nine uuid; three uuid; own uuid; begin
  options:=array(select current_setting('publish_test.marker')||' option '||n from generate_series(1,9)n);
  nine:=public.save_caption_draft(current_setting('publish_test.photo'),'Nine options','test-model','mixed',options);
  three:=public.save_caption_draft(current_setting('publish_test.photo'),'Three options','Manual','wholesome',array[options[4],'Legacy option two '||current_setting('publish_test.marker'),'Legacy option three '||current_setting('publish_test.marker')]);
  own:=public.save_caption_draft(current_setting('publish_test.photo'),'Owner options','Manual','dry',array['Owner one '||current_setting('publish_test.marker'),'Owner two '||current_setting('publish_test.marker'),'Owner three '||current_setting('publish_test.marker')]);
  perform set_config('publish_test.nine',nine::text,true);perform set_config('publish_test.three',three::text,true);perform set_config('publish_test.own',own::text,true);
  begin perform public.studio_publish_caption_draft(nine,0,1); raise exception 'Ordinary user could publish through the superadmin RPC'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
update public.profiles set role='user' where user_id=current_setting('publish_test.admin')::uuid;
select set_config('request.jwt.claim.sub',current_setting('publish_test.admin'),true);
set local role authenticated;
do $$ declare draft public.caption_drafts%rowtype; post uuid; duplicate uuid; begin
  if public.is_admin() or not public.prompt_studio_is_superadmin() then raise exception 'Flag-only setup failed'; end if;
  select * into draft from public.caption_drafts where id=current_setting('publish_test.nine')::uuid;
  perform public.studio_update_caption_draft(draft.id,1,draft.captions,'mixed','Edited before publishing','test-model',null);
  begin perform public.studio_publish_caption_draft(draft.id,3,1); raise exception 'A stale draft was published'; exception when serialization_failure then null; end;
  begin perform public.studio_publish_caption_draft(current_setting('publish_test.three')::uuid,3,1); raise exception 'Out-of-range three-option choice accepted'; exception when invalid_parameter_value then null; end;
  post:=public.studio_publish_caption_draft(draft.id,3,2);
  if public.studio_publish_caption_draft(draft.id,3,2)<>post then raise exception 'Retry created a duplicate post'; end if;
  begin perform public.studio_publish_caption_draft(draft.id,0,2); raise exception 'Changed selection republished a draft'; exception when serialization_failure then null; end;
  duplicate:=public.studio_publish_caption_draft(current_setting('publish_test.three')::uuid,0,1);
  if duplicate<>post then raise exception 'Equivalent captions from different drafts created duplicate media'; end if;
  perform set_config('publish_test.post',post::text,true);
  select * into draft from public.caption_drafts where id=draft.id;
  if draft.published_generation_id<>post or draft.selected_index<>3 or draft.edit_revision<>3 then raise exception 'Publication did not update the draft selection and revision'; end if;
  begin perform public.studio_publish_caption_draft(gen_random_uuid(),0,1); raise exception 'Missing draft accepted'; exception when no_data_found then null; end;
end; $$;
reset role;
-- Ownership is private; inspect it as the test owner without widening grants.
do $$ begin
  if not exists(select 1 from public.ai_generations where id=current_setting('publish_test.post')::uuid and user_id=current_setting('publish_test.owner')::uuid
      and style='wholesome' and caption=current_setting('publish_test.marker')||' option 4'
      and image_path=current_setting('publish_test.photo')) then raise exception 'Creator, image, humor style or caption changed'; end if;
  if (select count(*) from public.ai_generations where user_id=current_setting('publish_test.owner')::uuid and caption=current_setting('publish_test.marker')||' option 4')<>1 then raise exception 'Duplicate rows exist'; end if;
end; $$;
-- The personal app retains its existing owner-only publishing behavior.
select set_config('request.jwt.claim.sub',current_setting('publish_test.owner'),true);
set local role authenticated;
do $$ declare saved uuid; begin
  saved:=public.publish_caption_choice(current_setting('publish_test.own')::uuid,2);
  if saved is null or public.publish_caption_choice(current_setting('publish_test.own')::uuid,2)<>saved then raise exception 'Legacy owner publication changed'; end if;
end; $$;
reset role;
set local role anon;
do $$ declare visible record; begin
  -- Exactly the columns used by HumorProject Personal's public CaptionFeed.
  select id,situation,caption,style,created_at,image_path into visible from public.ai_generations
    where id=current_setting('publish_test.post')::uuid;
  if not found or visible.caption<>current_setting('publish_test.marker')||' option 4' then
    raise exception 'Studio publication is missing from the Personal public feed';
  end if;
  if not exists(select 1 from storage.objects where bucket_id='caption-images' and name=visible.image_path) then
    raise exception 'The published photo is unavailable to Personal visitors';
  end if;
  begin perform public.studio_publish_caption_draft(gen_random_uuid(),0,1); raise exception 'Anonymous publication allowed'; exception when insufficient_privilege then null; end;
end; $$;
rollback;
select 'PASS: superadmin publication, creator preservation, three/nine-option styles, stale/missing/invalid denial, duplicate-safe retries legacy owner compatibility and HumorProject Personal public-feed visibility' as result;

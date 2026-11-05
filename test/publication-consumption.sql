-- Exercises all three publishing entry points and rolls back all test changes.
begin;
select set_config('consume.admin',(select user_id::text from public.profiles where role='admin' and is_superadmin and private.caption_draft_daily_usage(user_id)<7 limit 1),true);
select set_config('consume.photo',(select name from storage.objects where bucket_id='caption-images' and storage.extension(name) in ('jpg','png','webp') and (metadata->>'size')::bigint between 1 and 3145728 limit 1),true);
select set_config('consume.marker',gen_random_uuid()::text,true);
select set_config('consume.before',private.caption_draft_daily_usage(current_setting('consume.admin')::uuid)::text,true);
select set_config('request.jwt.claim.sub',current_setting('consume.admin'),true);
set local role authenticated;
do $$ declare a uuid; b uuid; c uuid; keep uuid; p uuid; options text[]; begin
  options:=array(select current_setting('consume.marker')||' option '||n from generate_series(1,9)n);
  a:=public.save_caption_draft(current_setting('consume.photo'),'Owner publish','Manual','mixed',options);
  perform public.link_prompt_chain_caption_media('aabbbbbb-1111-4111-8111-111111111111','Consumption test',1,a);
  p:=public.publish_caption_choice(a,0);
  if exists(select 1 from public.caption_drafts where id=a) then raise exception 'Personal publication retained its draft options'; end if;
  if public.publish_caption_choice(a,0)<>p then raise exception 'Owner retry lost idempotence'; end if;
  if not exists(select 1 from public.prompt_chain_published_media where generation_id=p and chain_id='aabbbbbb-1111-4111-8111-111111111111') then raise exception 'Chain-specific published history lost'; end if;
  options[1]:=current_setting('consume.marker')||' second set';
  b:=public.save_caption_draft(current_setting('consume.photo'),'Studio publish','Manual','mixed',options);
  p:=public.studio_publish_caption_draft(b,4,1);
  if exists(select 1 from public.caption_drafts where id=b) then raise exception 'Studio publication retained its draft options'; end if;
  if public.studio_publish_caption_draft(b,4,1)<>p then raise exception 'Studio retry created another post'; end if;
  c:=public.save_caption_draft(current_setting('consume.photo'),'Admin publish','Manual','dry',array[current_setting('consume.marker')||' Admin selected','Other Admin option','Third Admin option']);
  keep:=public.save_caption_draft(current_setting('consume.photo'),'Unrelated options','Manual','dry',array[current_setting('consume.marker')||' Kept one','Kept two','Kept three']);
  p:=public.admin_create_image_generation(auth.uid(),current_setting('consume.marker')||' Admin selected','Photo','dry','Manual','Admin publish',current_setting('consume.photo'));
  if exists(select 1 from public.caption_drafts where id=c) then raise exception 'Admin publication retained matching draft options'; end if;
  if not exists(select 1 from public.caption_drafts where id=keep) then raise exception 'Publishing removed unrelated options on the same photo'; end if;
  perform set_config('consume.published',p::text,true);perform set_config('consume.draft',a::text,true);
end; $$;
reset role;
do $$ begin
  if private.caption_draft_daily_usage(current_setting('consume.admin')::uuid)<>current_setting('consume.before')::bigint+4 then raise exception 'Publishing reset daily usage'; end if;
  if not exists(select 1 from private.caption_publication_receipts where draft_id=current_setting('consume.draft')::uuid) then raise exception 'Publication receipt missing'; end if;
  if exists(select 1 from public.caption_drafts where published_generation_id is not null) then raise exception 'Published drafts remain'; end if;
end; $$;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles where role='user' and not is_superadmin limit 1),true);
set local role authenticated;
do $$ begin
  begin perform public.publish_caption_choice(current_setting('consume.draft')::uuid,0); raise exception 'Another user accessed the owner receipt'; exception when insufficient_privilege then null; end;
  begin perform 1 from private.caption_publication_receipts; raise exception 'Private receipts exposed'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
set local role anon;
do $$ begin
  if not exists(select 1 from public.ai_generations where id=current_setting('consume.published')::uuid) then raise exception 'Selected post missing from public feed'; end if;
end; $$;
rollback;
select 'PASS: Personal, Studio and Admin publication consume drafts; retries, quota, chain history, shared images and unrelated drafts are preserved' as result;

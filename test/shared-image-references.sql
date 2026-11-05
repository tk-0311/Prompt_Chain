-- Uses two existing files, changes only database records, then rolls back.
begin;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles where role='admin' and is_superadmin limit 1),true);
select set_config('test.target_id',(select id::text from storage.objects where bucket_id='caption-images' and (metadata->>'size')::bigint between 1 and 3145728 order by created_at limit 1),true);
select set_config('test.source_id',(select id::text from storage.objects where bucket_id='caption-images' and id<>current_setting('test.target_id')::uuid and metadata->>'mimetype' in ('image/png','image/jpeg','image/webp') and (metadata->>'size')::bigint between 1 and 3145728 order by created_at limit 1),true);
select set_config('test.target_path',(select name from storage.objects where id=current_setting('test.target_id')::uuid),true);
select set_config('test.source_path',(select name from storage.objects where id=current_setting('test.source_id')::uuid),true);
insert into public.prompt_chain_runs(id,chain_name,chain_revision,steps,input_media,created_by,status)
values('fe884d4a-5240-483c-981f-8f21b87ce006','Image replacement rollback test',1,'[{"title":"Photo"}]',
 jsonb_build_array(jsonb_build_object('bucket','caption-images','path',current_setting('test.target_path'),'mime_type','image/png')),auth.uid(),'completed');
insert into public.prompt_chain_run_steps(run_id,position,title,model,text,media,duration_ms)
values('fe884d4a-5240-483c-981f-8f21b87ce006',0,'Photo','test-model','Saved output',
 jsonb_build_array(jsonb_build_object('bucket','caption-images','path',current_setting('test.target_path'),'mime_type','image/png')),1);
set local role authenticated;
do $$ declare before_count bigint; source_count bigint; result jsonb; links jsonb; begin
 before_count:=(public.admin_get_storage_image(current_setting('test.target_id')::uuid)->>'references')::bigint;
 source_count:=(public.admin_get_storage_image(current_setting('test.source_id')::uuid)->>'references')::bigint;
 links:=public.admin_get_image_linked_records(current_setting('test.target_id')::uuid);
 if (links->>'total')::bigint<>before_count then raise exception 'Native reference listing/count mismatch'; end if;
 if not exists(select 1 from jsonb_array_elements(links->'records') r where r->>'kind'='chain_run') or not exists(select 1 from jsonb_array_elements(links->'records') r where r->>'kind'='chain_step') then raise exception 'Studio input/output links missing'; end if;
 result:=public.admin_relink_saved_image(current_setting('test.target_id')::uuid,current_setting('test.source_id')::uuid);
 if (result->>'chainRuns')::integer<>1 or (result->>'chainSteps')::integer<>1 then raise exception 'Studio references not relinked'; end if;
 if (result->>'updated')::bigint<>before_count then raise exception 'Relinking missed a record'; end if;
 if (public.admin_get_storage_image(current_setting('test.target_id')::uuid)->>'references')::bigint<>0 then raise exception 'Old image still referenced'; end if;
 if (public.admin_get_storage_image(current_setting('test.source_id')::uuid)->>'references')::bigint<>before_count+source_count then raise exception 'Replacement count mismatch'; end if;
 if private.saved_image_is_unused(current_setting('test.source_id')::uuid) then raise exception 'Shared photo can be deleted'; end if;
end; $$;
rollback;
select 'PASS: Studio image input/output listing, shared reference guards and atomic admin relinking; all test changes rolled back' as result;

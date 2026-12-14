-- Integration assertions use existing identities and roll back all test records.
-- Run after HP_admin_panel/database/retire-model-default-delete-guard.sql.
begin;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles where is_superadmin and role = 'admin' order by created_at limit 1),true);
set local role authenticated;
do $$
declare c uuid; r uuid; lease jsonb; initial jsonb; changed jsonb; token uuid; gm public.ai_models; groq public.ai_models; throwaway uuid; failed_constraint text;
begin
  if not coalesce(public.prompt_studio_is_superadmin(), false) or not coalesce(public.is_admin(), false) then raise exception 'A Studio superadmin with the Admin role is required'; end if;
  select * into strict gm from public.ai_models where provider='gemini' and model_id='gemini-3.6-flash' and api_base_url is null;
  select * into strict groq from public.ai_models where provider='openai_compatible' and model_id='openai/gpt-oss-20b' and api_base_url='https://api.groq.com/openai/v1';
  initial := jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'title','First','prompt','Describe','model',gm.model_id,'model_id',gm.id,'include_image',true,'output_type','text'),jsonb_build_object('id',gen_random_uuid(),'title','Second','prompt','Joke','model','untrusted-client-slug','model_id',groq.id,'include_image',false,'output_type','text'));
  c := public.save_prompt_chain(null,null,'Integration test','Rollback only',initial);
  if (select count(*) from public.prompt_chain_steps where chain_id=c) <> 2 then raise exception 'Create failed'; end if;
  if not exists(select 1 from public.prompt_chain_steps where chain_id=c and model_id=groq.id and model=groq.model_id) then raise exception 'Trusted model resolution failed'; end if;
  begin perform public.save_prompt_chain(c,1,'Bad model','',jsonb_build_array((initial->0)||jsonb_build_object('model_id',gen_random_uuid()))); raise exception 'Unregistered model accepted'; exception when invalid_parameter_value then null; end;
  if (select revision from public.prompt_chains where id=c) <> 1 then raise exception 'Failed save was not atomic'; end if;
  changed := jsonb_build_array(initial->1,initial->0);
  perform public.save_prompt_chain(c,1,'Updated name','Updated description',changed);
  if (select title from public.prompt_chain_steps where chain_id=c and position=0) <> 'Second' then raise exception 'Reorder failed'; end if;
  begin perform public.save_prompt_chain(c,1,'Stale update','',initial); raise exception 'Stale revision accepted'; exception when serialization_failure then null; end;
  if (select revision from public.prompt_chains where id=c) <> 2 then raise exception 'Revision failed'; end if;
  insert into public.prompt_chain_runs(chain_id,chain_name,chain_revision,steps,created_by) values(c,'Updated name',2,changed,auth.uid()) returning id into r;
  lease := public.claim_prompt_chain_step(r,false); token := (lease->>'lease_token')::uuid;
  begin perform public.claim_prompt_chain_step(r,false); raise exception 'Duplicate lease accepted'; exception when lock_not_available then null; end;
  perform public.finish_prompt_chain_step(r,token,jsonb_build_object('text','Actual test output','media','[]'::jsonb,'duration_ms',1));
  begin perform public.finish_prompt_chain_step(r,token,jsonb_build_object('text','Duplicate','media','[]'::jsonb,'duration_ms',1)); raise exception 'Duplicate output accepted'; exception when serialization_failure then null; end;
  perform public.save_prompt_chain(c,2,'Edited while running','',jsonb_build_array(initial->0));
  if (select jsonb_array_length(steps) from public.prompt_chain_runs where id=r) <> 2 then raise exception 'Run snapshot changed'; end if;
  lease := public.claim_prompt_chain_step(r,false);
  perform public.finish_prompt_chain_step(r,(lease->>'lease_token')::uuid,jsonb_build_object('text','Final output','media','[]'::jsonb,'duration_ms',1));
  if (select status from public.prompt_chain_runs where id=r) <> 'completed' then raise exception 'Run completion failed'; end if;
  insert into public.ai_models(name,provider,model_id) values('Rollback-only catalog model','gemini','gemini-test-'||gen_random_uuid()::text) returning id into throwaway;
  perform public.save_prompt_chain(c,3,'Delete reference test','',jsonb_build_array((initial->0)||jsonb_build_object('model_id',throwaway)));
  insert into public.ai_model_defaults(surface,model_id) values('admin_panel',throwaway)
    on conflict (surface) do update set model_id=excluded.model_id;
  begin
    delete from public.ai_models where id=throwaway;
    raise exception 'Deleting a referenced model should fail';
  exception when foreign_key_violation then
    get stacked diagnostics failed_constraint = constraint_name;
    if failed_constraint is distinct from 'prompt_chain_steps_model_id_fkey' then raise; end if;
  end;
  if not exists(select 1 from public.prompt_chain_steps where chain_id=c and position=0 and model_id=throwaway) then raise exception 'The saved step lost its selected model'; end if;
  delete from public.prompt_chains where id=c;
  if exists(select 1 from public.prompt_chain_steps where chain_id=c) then raise exception 'Step cascade failed'; end if;
  if not exists(select 1 from public.prompt_chain_runs where id=r and chain_id is null) then raise exception 'Run history was not retained'; end if;
  delete from public.ai_models where id=throwaway;
  if not found then raise exception 'Could not delete the unreferenced model'; end if;
  if exists(select 1 from public.ai_model_defaults where model_id=throwaway) then raise exception 'Obsolete model default was retained'; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles where not is_superadmin order by created_at limit 1),true);
set local role authenticated;
do $$
begin
  if public.prompt_studio_is_superadmin() then raise exception 'Regular user treated as superadmin'; end if;
  if exists(select 1 from public.prompt_chains) or exists(select 1 from public.prompt_chain_steps) or exists(select 1 from public.prompt_chain_runs) or exists(select 1 from public.prompt_chain_run_steps) then raise exception 'Regular user can read studio data'; end if;
  begin insert into public.prompt_chains(name,created_by) values('Unauthorized',auth.uid()); raise exception 'Regular user can write'; exception when insufficient_privilege then null; end;
  begin update public.profiles set is_superadmin=true where user_id=auth.uid(); raise exception 'Self-promotion allowed'; exception when insufficient_privilege then null; end;
  begin perform public.claim_prompt_chain_step(gen_random_uuid(),false); raise exception 'Regular user can run'; exception when insufficient_privilege then null; end;
  begin insert into storage.objects(bucket_id,name) values('prompt-chain-media','unauthorized-test.png'); raise exception 'Regular user can upload'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role anon;
do $$ begin
  begin perform 1 from public.prompt_chains; raise exception 'Anonymous read allowed'; exception when insufficient_privilege then null; end;
  begin perform public.prompt_studio_is_superadmin(); raise exception 'Anonymous RPC allowed'; exception when insufficient_privilege then null; end;
end $$;
rollback;
select 'PASS: shared-model references, trusted model resolution, atomic failure, catalog deletion compatibility, CRUD, reordering, stale writes, snapshots, execution leases, history retention, user/anonymous denial and self-promotion prevention' as result;

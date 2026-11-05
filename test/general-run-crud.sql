begin;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles where is_superadmin limit 1),true);
set local role authenticated;
do $$ <<checks>> declare id uuid:=gen_random_uuid(); claimed jsonb; begin
  insert into public.prompt_chain_runs(id,chain_name,chain_revision,steps,input_text,created_by)
  values(id,'Snapshot chain',1,'[{"id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","title":"Response","prompt":"Respond","model":"test","include_image":false,"output_type":"text"}]','Original',auth.uid());
  perform public.update_prompt_chain_run(id,1,'Renamed run','New starting input','Notes');
  if not exists(select 1 from public.prompt_chain_runs r where r.id=checks.id and r.edit_revision=2 and r.input_text='New starting input' and r.display_name='Renamed run') then raise exception 'Update failed'; end if;
  begin perform public.update_prompt_chain_run(id,1,'Stale','New starting input',''); raise exception 'Stale edit allowed'; exception when serialization_failure then null; end;
  claimed:=public.claim_prompt_chain_step(id,false);
  begin perform public.update_prompt_chain_run(id,3,'Busy','New starting input',''); raise exception 'Active edit allowed'; exception when lock_not_available then null; end;
  begin perform public.delete_prompt_chain_run(id,3); raise exception 'Active delete allowed'; exception when lock_not_available then null; end;
  perform public.finish_prompt_chain_step(id,(claimed->>'lease_token')::uuid,'{"text":"Recorded AI response","media":[],"duration_ms":1}');
  begin perform public.update_prompt_chain_run(id,4,'Changed','Different input',''); raise exception 'Executed input rewritten'; exception when invalid_parameter_value then null; end;
  perform public.update_prompt_chain_run(id,4,'Final label','New starting input','Final notes');
  if not exists(select 1 from public.prompt_chain_run_steps s where s.run_id=checks.id and s.text='Recorded AI response') then raise exception 'Response changed during metadata edit'; end if;
  if not public.delete_prompt_chain_run(id,5) then raise exception 'Delete failed'; end if;
  if exists(select 1 from public.prompt_chain_run_steps s where s.run_id=checks.id) then raise exception 'Deleted run left outputs behind'; end if;
  if public.delete_prompt_chain_run(id,5) then raise exception 'Missing run deletion succeeded'; end if;
end; $$;
reset role;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles where not is_superadmin limit 1),true);
set local role authenticated;
do $$ begin
  begin perform public.update_prompt_chain_run(gen_random_uuid(),1,'Denied','',''); raise exception 'Ordinary user edited a run'; exception when insufficient_privilege then null; end;
  begin perform public.delete_prompt_chain_run(gen_random_uuid(),1); raise exception 'Ordinary user deleted a run'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
set local role anon;
do $$ begin
  begin perform public.delete_prompt_chain_run(gen_random_uuid(),1); raise exception 'Anonymous delete allowed'; exception when insufficient_privilege then null; end;
end; $$;
rollback;
select 'PASS: run creation, metadata/input edits, immutable responses, stale/active protection, cascading deletion and access denial' as result;

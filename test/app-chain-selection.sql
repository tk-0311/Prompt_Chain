-- Assignment changes and all fixture chains roll back. Live choices stay intact.
begin;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles where is_superadmin order by created_at limit 1),true);
set local role authenticated;
do $$
declare original_a public.prompt_chain_assignments; original_b public.prompt_chain_assignments;
  changed_a public.prompt_chain_assignments; changed_b public.prompt_chain_assignments;
  c uuid; invalid uuid; missing uuid; model uuid; slug text; steps jsonb; result jsonb; v integer;
begin
  select * into strict original_a from public.prompt_chain_assignments where surface='admin_panel';
  select * into strict original_b from public.prompt_chain_assignments where surface='humor_project';
  select id,model_id into strict model,slug from public.ai_models where provider='gemini' and model_id='gemini-3.6-flash' and api_base_url is null;
  steps := jsonb_build_array(
    jsonb_build_object('id',gen_random_uuid(),'title','Disabled image generator','prompt','Not executed','model_id',model,'model',slug,'include_image',false,'output_type','image','enabled',false),
    jsonb_build_object('id',gen_random_uuid(),'title','Describe','prompt','Describe the photo','model_id',model,'model',slug,'include_image',true,'output_type','text','enabled',true));
  c := public.save_prompt_chain(null,null,'Assignment fixture','Rollback only',steps);
  -- A future stored timestamp must still advance, including within one transaction.
  update public.prompt_chain_assignments set updated_at='2999-01-01T00:00:00.123456+00' where surface='admin_panel' returning * into original_a;
  result := public.assign_prompt_chain('admin_panel',c,original_a.chain_id,original_a.updated_at,1);
  select * into changed_a from public.prompt_chain_assignments where surface='admin_panel';
  if changed_a.chain_id<>c or changed_a.updated_at<=original_a.updated_at or result->>'chain_id'<>c::text then raise exception 'Assignment did not apply atomically'; end if;
  if (select chain_id from public.prompt_chain_assignments where surface='humor_project')<>original_b.chain_id then raise exception 'Other app assignment changed'; end if;
  if public.get_prompt_chain_for_surface('admin_panel',false)->>'id'<>c::text or jsonb_array_length(public.get_prompt_chain_for_surface('admin_panel',false)->'steps')<>1 then raise exception 'Runtime getter did not use assigned active chain'; end if;
  perform public.assign_prompt_chain('humor_project',c,original_b.chain_id,original_b.updated_at,1);
  select * into changed_b from public.prompt_chain_assignments where surface='humor_project';
  if changed_b.chain_id<>c then raise exception 'Apps cannot share a chain'; end if;
  begin perform public.assign_prompt_chain('admin_panel',original_a.chain_id,original_a.chain_id,original_a.updated_at,1); raise exception 'Stale assignment accepted'; exception when serialization_failure then null; end;
  -- Return to the original ID, then reject an older timestamp for that same ID.
  select revision into v from public.prompt_chains where id=original_a.chain_id;
  perform public.assign_prompt_chain('admin_panel',original_a.chain_id,changed_a.chain_id,changed_a.updated_at,v);
  select * into changed_a from public.prompt_chain_assignments where surface='admin_panel';
  begin perform public.assign_prompt_chain('admin_panel',c,original_a.chain_id,original_a.updated_at,1); raise exception 'Stale same-ID assignment accepted'; exception when serialization_failure then null; end;
  result := public.assign_prompt_chain('admin_panel',changed_a.chain_id,changed_a.chain_id,changed_a.updated_at,v);
  if (result->>'updated_at')::timestamptz<>changed_a.updated_at then raise exception 'No-op assignment rewrote timestamp'; end if;
  perform public.save_prompt_chain(c,1,'Edited candidate','',steps);
  begin perform public.assign_prompt_chain('admin_panel',c,changed_a.chain_id,changed_a.updated_at,1); raise exception 'Stale target revision accepted'; exception when serialization_failure then null; end;
  -- Active image outputs, missing source images, no active steps and missing models fail.
  invalid := public.save_prompt_chain(null,null,'Text-only fixture','',jsonb_build_array((steps->1)||jsonb_build_object('id',gen_random_uuid(),'include_image',false)));
  begin perform public.assign_prompt_chain('admin_panel',invalid,changed_a.chain_id,changed_a.updated_at,1); raise exception 'No-source chain assigned'; exception when invalid_parameter_value then null; end;
  invalid := public.save_prompt_chain(null,null,'Image-output fixture','',jsonb_build_array((steps->1)||jsonb_build_object('id',gen_random_uuid(),'output_type','image')));
  begin perform public.assign_prompt_chain('admin_panel',invalid,changed_a.chain_id,changed_a.updated_at,1); raise exception 'Image-output chain assigned'; exception when invalid_parameter_value then null; end;
  insert into public.prompt_chains(name,created_by) values('Empty fixture',auth.uid()) returning id into invalid;
  begin perform public.assign_prompt_chain('admin_panel',invalid,changed_a.chain_id,changed_a.updated_at,1); raise exception 'Empty chain assigned'; exception when invalid_parameter_value then null; end;
  insert into public.prompt_chains(name,created_by) values('Missing-model fixture',auth.uid()) returning id into missing;
  insert into public.prompt_chain_steps(chain_id,position,title,prompt,model,model_id,include_image,output_type) values(missing,0,'Missing model','Describe','gemini-deleted',null,true,'text');
  begin perform public.assign_prompt_chain('admin_panel',missing,changed_a.chain_id,changed_a.updated_at,1); raise exception 'Missing-model chain assigned'; exception when invalid_parameter_value then null; end;
  begin perform public.assign_prompt_chain('unsupported',c,changed_a.chain_id,changed_a.updated_at,2); raise exception 'Unknown app accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.assign_prompt_chain('admin_panel',gen_random_uuid(),changed_a.chain_id,changed_a.updated_at,1); raise exception 'Deleted candidate accepted'; exception when no_data_found then null; end;
  -- Existing editor can no longer save its old app chain after a reassignment.
  begin perform public.save_caption_chain('humor_project',original_b.chain_id,1,'Stale editor','',steps); raise exception 'Stale app editor accepted'; exception when serialization_failure then null; end;
  begin perform public.save_prompt_chain(c,2,'Invalid edit','',jsonb_build_array((steps->1)||jsonb_build_object('include_image',false))); raise exception 'Assigned chain lost photo requirement'; exception when invalid_parameter_value then null; end;
  begin delete from public.prompt_chains where id=c; raise exception 'Assigned chain deleted'; exception when foreign_key_violation then null; end;
  select revision into v from public.prompt_chains where id=original_b.chain_id;
  perform public.assign_prompt_chain('humor_project',original_b.chain_id,changed_b.chain_id,changed_b.updated_at,v);
  delete from public.prompt_chains where id=c;
  if exists(select 1 from public.prompt_chains where id=c) then raise exception 'Unassigned chain could not be deleted'; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles where not is_superadmin and role<>'admin' order by created_at limit 1),true);
set local role authenticated;
do $$ begin
  begin perform public.assign_prompt_chain('admin_panel',gen_random_uuid(),gen_random_uuid(),now(),1); raise exception 'Regular user assigned a chain'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role anon;
do $$ begin
  begin perform public.assign_prompt_chain('humor_project',gen_random_uuid(),gen_random_uuid(),now(),1); raise exception 'Anonymous assignment allowed'; exception when insufficient_privilege then null; end;
end $$;
rollback;
select 'PASS: independent/shared app choices, active runtime lookup, exact timestamp CAS, monotonic/no-op stamps, stale assignment/revision/editor rejection, caption checks, deletion guards and access denial' result;

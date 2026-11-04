-- Canonical-chain integration assertions. All changes roll back.
begin;
do $$ begin
  if (select count(*) from public.prompt_chain_assignments) <> 2 then raise exception 'Missing application assignments'; end if;
  if exists(select 1 from public.ai_caption_prompt_chain_steps old
    join public.ai_caption_prompt_chains legacy on legacy.id=old.chain_id
    join public.prompt_chain_assignments a on a.surface=legacy.surface
    left join public.prompt_chain_steps current on current.id=old.id and current.chain_id=a.chain_id
    where current.id is null or current.position<>old.position or current.title<>old.title or current.prompt<>old.prompt
      or current.model_id<>old.model_id or current.include_image<>old.include_image or current.enabled<>old.enabled)
  then raise exception 'Migration changed an existing prompt step'; end if;
end $$;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles where is_superadmin order by created_at limit 1),true);
set local role authenticated;
do $$
declare chain jsonb; saved uuid; steps jsonb; version integer; after jsonb;
begin
  chain := public.get_prompt_chain_for_surface('admin_panel',true);
  if chain->>'id' is null or chain->>'revision' is null or chain->>'name' is null then raise exception 'Wrong canonical chain shape'; end if;
  if (chain->'steps'->0) ? 'modelId' or not ((chain->'steps'->0) ?& array['model_id','model','include_image','output_type','enabled','id','position']) then raise exception 'Wrong canonical step shape'; end if;
  select jsonb_agg((chain->'steps'->0)||jsonb_build_object('id',gen_random_uuid(),'position',n,'title',repeat('n',100),'prompt',repeat('p',12000),'include_image',n=0,'enabled',n<>3) order by n) into steps from generate_series(0,19) n;
  saved := public.save_caption_chain('admin_panel',(chain->>'id')::uuid,(chain->>'revision')::integer,'From admin','Canonical twenty-step test',steps);
  after := public.get_prompt_chain_for_surface('admin_panel',true);
  version := (after->>'revision')::integer;
  if (select count(*) from public.prompt_chain_steps where chain_id=saved)<>20 or jsonb_array_length(after->'steps')<>20 then raise exception 'Shared twenty-step save failed'; end if;
  if after->'steps'->3->>'enabled'<>'false' or after->'steps'->3->>'id'<>steps->3->>'id' then raise exception 'Disabled step identity changed'; end if;
  begin perform public.save_caption_chain('admin_panel',saved,(chain->>'revision')::integer,'Stale','',steps); raise exception 'Stale write accepted'; exception when serialization_failure then null; end;
  perform public.save_prompt_chain(saved,version,'From Prompt Studio','Same rows',steps);
  after := public.get_prompt_chain_for_surface('admin_panel',true);
  if after->>'name'<>'From Prompt Studio' then raise exception 'Editors do not share data'; end if;
  begin perform public.save_prompt_chain(saved,(after->>'revision')::integer,'Invalid','',jsonb_build_array((steps->0)||jsonb_build_object('include_image',false))); raise exception 'Caption photo requirement bypassed'; exception when invalid_parameter_value then null; end;
  begin perform public.save_caption_chain('admin_panel',saved,(after->>'revision')::integer,'Disabled','',jsonb_build_array((steps->0)||jsonb_build_object('enabled',false))); raise exception 'Zero active steps accepted'; exception when invalid_parameter_value then null; end;
  begin delete from public.prompt_chains where id=saved; raise exception 'Assigned chain deleted'; exception when foreign_key_violation then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub',(select user_id::text from public.profiles where not is_superadmin and role<>'admin' order by created_at limit 1),true);
set local role authenticated;
do $$
declare chain jsonb; history jsonb;
begin
  chain := public.get_prompt_chain_for_surface('humor_project',false);
  if chain->>'id' is null or exists(select 1 from jsonb_array_elements(chain->'steps') s where s->>'enabled'='false') then raise exception 'Configured community chain unavailable or exposes disabled steps'; end if;
  begin perform public.get_prompt_chain_for_surface('admin_panel',false); raise exception 'Community can read admin chain'; exception when insufficient_privilege then null; end;
  begin perform public.get_prompt_chain_for_surface('humor_project',true); raise exception 'Community can inspect disabled prompts'; exception when insufficient_privilege then null; end;
  if exists(select 1 from public.prompt_chains) or exists(select 1 from public.prompt_chain_assignments) then raise exception 'Community can read private Studio tables'; end if;
  begin perform public.save_caption_chain('humor_project',(chain->>'id')::uuid,1,'Unauthorized','',chain->'steps'); raise exception 'Community can edit configured chain'; exception when insufficient_privilege then null; end;
  select jsonb_agg(jsonb_build_object('index',n,'position',n,'title',repeat('t',100),'model','gemini-3.6-flash','modelName','Gemini','provider','gemini','includeImage',n=1,'status','completed','response','Visible fixture output','durationMs',1) order by n) into history from generate_series(1,20) n;
  perform public.record_caption_chain_run('humor_project','completed',20,history,null);
end $$;
reset role;
set local role anon;
do $$ begin
  begin perform public.get_prompt_chain_for_surface('humor_project',false); raise exception 'Anonymous getter allowed'; exception when insufficient_privilege then null; end;
end $$;
rollback;
select 'PASS: migrated data preserved, canonical format, shared edits, twenty steps, disabled steps, stale-write rejection, caption validation, history and authorization' result;

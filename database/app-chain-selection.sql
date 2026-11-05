-- App-specific chain selection, with atomic stale-write protection.
begin;
create function public.assign_prompt_chain(p_surface text,p_chain_id uuid,p_expected_chain_id uuid,p_expected_updated_at timestamptz,p_revision integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare bound public.prompt_chain_assignments; target public.prompt_chains; first_image boolean;
begin
  if not public.prompt_studio_is_superadmin() then raise exception 'Superadmin required' using errcode='42501'; end if;
  if p_surface is null or p_surface not in ('admin_panel','humor_project') or p_chain_id is null or p_revision is null or p_revision<1 then raise exception 'Invalid assignment' using errcode='22023'; end if;
  -- All app-specific writers lock the binding before locking its target chain.
  select * into bound from public.prompt_chain_assignments where surface=p_surface for update;
  if not found then raise exception 'Application assignment not found' using errcode='P0002'; end if;
  if bound.chain_id is distinct from p_expected_chain_id or bound.updated_at is distinct from p_expected_updated_at then raise exception 'Application assignment changed' using errcode='40001'; end if;
  select * into target from public.prompt_chains where id=p_chain_id for share;
  if not found then raise exception 'Chain not found' using errcode='P0002'; end if;
  if target.revision is distinct from p_revision then raise exception 'Chain revision changed' using errcode='40001'; end if;
  -- Normal saves hold the parent chain lock. Lock step rows as well so direct
  -- catalog deletion cannot clear a model reference during this validation.
  perform id from public.prompt_chain_steps where chain_id=p_chain_id order by position for share;
  select include_image into first_image from public.prompt_chain_steps where chain_id=p_chain_id and enabled order by position limit 1;
  if not coalesce(first_image,false)
    or exists(select 1 from public.prompt_chain_steps where chain_id=p_chain_id and enabled and output_type<>'text')
    or exists(select 1 from public.prompt_chain_steps s where s.chain_id=p_chain_id and (s.model_id is null or not exists(select 1 from public.ai_models m where m.id=s.model_id)))
  then raise exception 'Choose a caption chain with registered models, a photo on its first active step and text outputs' using errcode='22023'; end if;
  if bound.chain_id=p_chain_id then return to_jsonb(bound); end if;
  update public.prompt_chain_assignments set chain_id=p_chain_id,
    updated_at=greatest(clock_timestamp(),bound.updated_at+interval '1 microsecond')
    where surface=p_surface returning * into bound;
  return to_jsonb(bound);
end;
$$;
revoke all on function public.assign_prompt_chain(text,uuid,uuid,timestamptz,integer) from public,anon;
grant execute on function public.assign_prompt_chain(text,uuid,uuid,timestamptz,integer) to authenticated;

CREATE OR REPLACE FUNCTION public.save_prompt_chain(p_id uuid, p_revision integer, p_name text, p_description text, p_steps jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare saved_id uuid; current_revision integer; step jsonb; selected_id uuid; selected_slug text; resolved jsonb := '[]'::jsonb;
begin
  if not public.prompt_studio_is_superadmin() then raise exception 'Superadmin required' using errcode='42501'; end if;
  if p_steps is null or jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) not between 1 and 20 then raise exception 'A chain needs 1-20 steps' using errcode='22023'; end if;
  -- Resolve trusted provider identifiers from the shared catalog. Legacy Gemini
  -- steps can still be saved by exact slug, without changing other applications.
  for step in select value from jsonb_array_elements(p_steps) loop
    if step ? 'enabled' and jsonb_typeof(step->'enabled') <> 'boolean' then raise exception 'Invalid enabled flag' using errcode='22023'; end if;
    selected_id := null;
    if nullif(step->>'model_id','') is not null then
      select id,model_id into selected_id,selected_slug from public.ai_models where id=(step->>'model_id')::uuid;
    else
      select id,model_id into selected_id,selected_slug from public.ai_models where provider='gemini' and model_id=step->>'model' and api_base_url is null;
    end if;
    if selected_id is null then raise exception 'Choose a registered model' using errcode='22023'; end if;
    resolved := resolved || jsonb_build_array(step || jsonb_build_object('model_id',selected_id,'model',selected_slug));
  end loop;
  if not exists(select 1 from jsonb_array_elements(resolved) s where coalesce((s->>'enabled')::boolean,true)) then raise exception 'Enable at least one step' using errcode='22023'; end if;
  if p_id is null then
    insert into public.prompt_chains(name,description,created_by) values(btrim(p_name),btrim(p_description),auth.uid()) returning id into saved_id;
  else
    select revision into current_revision from public.prompt_chains where id=p_id for update;
    if not found then raise exception 'Chain not found' using errcode='P0002'; end if;
    if p_revision is distinct from current_revision then raise exception 'Chain has changed' using errcode='40001'; end if;
    -- Recheck assignment constraints after the chain lock; activation may have committed while this save waited.
    if exists(select 1 from public.prompt_chain_assignments where chain_id=p_id) and (
      exists(select 1 from jsonb_array_elements(resolved) s where coalesce((s->>'enabled')::boolean,true) and s->>'output_type' is distinct from 'text')
      or not coalesce((select (s->>'include_image')::boolean from jsonb_array_elements(resolved) with ordinality x(s,n) where coalesce((s->>'enabled')::boolean,true) order by n limit 1),false))
    then raise exception 'Assigned caption chains need a photo on the first active step and text outputs' using errcode='22023'; end if;
    saved_id := p_id;
    update public.prompt_chains set name=btrim(p_name),description=btrim(p_description),revision=revision+1,updated_at=now() where id=saved_id;
    delete from public.prompt_chain_steps where chain_id=saved_id;
  end if;
  insert into public.prompt_chain_steps(id,chain_id,position,title,prompt,model,model_id,include_image,output_type,enabled)
  select (s.value->>'id')::uuid,saved_id,(s.ordinality-1)::integer,btrim(s.value->>'title'),btrim(s.value->>'prompt'),s.value->>'model',(s.value->>'model_id')::uuid,(s.value->>'include_image')::boolean,s.value->>'output_type',coalesce((s.value->>'enabled')::boolean,true)
  from jsonb_array_elements(resolved) with ordinality s(value,ordinality);
  return saved_id;
end;
$function$;

commit;

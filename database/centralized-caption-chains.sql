-- One canonical chain format for Prompt Studio and both caption applications.
-- Legacy configuration/history remains intact for a staged application rollout.
begin;
alter table public.prompt_chain_steps add column enabled boolean not null default true;
alter table public.ai_caption_prompt_chain_steps add column model_snapshot jsonb;
update public.ai_caption_prompt_chain_steps s set model_snapshot=jsonb_build_object('id',m.id,'name',m.name,'provider',m.provider,'model_id',m.model_id,'api_base_url',m.api_base_url) from public.ai_models m where m.id=s.model_id;
-- Archived configurations retain their model identity without blocking catalog deletion.
alter table public.ai_caption_prompt_chain_steps drop constraint ai_caption_prompt_chain_steps_model_id_fkey;
create table public.prompt_chain_assignments (
  surface text primary key check (surface in ('admin_panel','humor_project')),
  chain_id uuid not null references public.prompt_chains(id) on delete restrict,
  updated_at timestamptz not null default now()
);
create index prompt_chain_assignments_chain_idx on public.prompt_chain_assignments(chain_id);
alter table public.prompt_chain_assignments enable row level security;
revoke all on public.prompt_chain_assignments from public,anon,authenticated;
grant select,insert,update,delete on public.prompt_chain_assignments to authenticated;
create policy prompt_chain_assignments_superadmin on public.prompt_chain_assignments for all to authenticated
  using ((select public.prompt_studio_is_superadmin())) with check ((select public.prompt_studio_is_superadmin()));

-- Preserve IDs, order, disabled steps, prompts and selected models. Never seed by
-- generated IDs; discover existing surface configurations and model references.
do $$
declare legacy record; saved uuid; creator uuid;
begin
  for legacy in select * from public.ai_caption_prompt_chains order by surface loop
    creator := coalesce(legacy.updated_by,(select user_id from public.profiles where is_superadmin order by created_at limit 1));
    if creator is null then raise exception 'A trusted creator is required to migrate caption chains'; end if;
    insert into public.prompt_chains(name,description,created_by,updated_at)
      values(case legacy.surface when 'admin_panel' then 'Admin Panel captions' else 'Humor Project captions' end,
        'Shared caption chain for '||legacy.surface,creator,legacy.updated_at) returning id into saved;
    insert into public.prompt_chain_steps(id,chain_id,position,title,prompt,model_id,model,include_image,output_type,enabled)
      select s.id,saved,s.position,s.title,s.prompt,s.model_id,m.model_id,s.include_image,'text',s.enabled
      from public.ai_caption_prompt_chain_steps s join public.ai_models m on m.id=s.model_id where s.chain_id=legacy.id order by s.position;
    insert into public.prompt_chain_assignments(surface,chain_id) values(legacy.surface,saved);
  end loop;
end $$;

create or replace function public.save_prompt_chain(p_id uuid,p_revision integer,p_name text,p_description text,p_steps jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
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
  if exists(select 1 from public.prompt_chain_assignments where chain_id=p_id) and (
    exists(select 1 from jsonb_array_elements(resolved) s where coalesce((s->>'enabled')::boolean,true) and s->>'output_type' is distinct from 'text')
    or not coalesce((select (s->>'include_image')::boolean from jsonb_array_elements(resolved) with ordinality x(s,n) where coalesce((s->>'enabled')::boolean,true) order by n limit 1),false))
  then raise exception 'Assigned caption chains need a photo on the first active step and text outputs' using errcode='22023'; end if;
  if p_id is null then
    insert into public.prompt_chains(name,description,created_by) values(btrim(p_name),btrim(p_description),auth.uid()) returning id into saved_id;
  else
    select revision into current_revision from public.prompt_chains where id=p_id for update;
    if not found then raise exception 'Chain not found' using errcode='P0002'; end if;
    if p_revision is distinct from current_revision then raise exception 'Chain has changed' using errcode='40001'; end if;
    saved_id := p_id;
    update public.prompt_chains set name=btrim(p_name),description=btrim(p_description),revision=revision+1,updated_at=now() where id=saved_id;
    delete from public.prompt_chain_steps where chain_id=saved_id;
  end if;
  insert into public.prompt_chain_steps(id,chain_id,position,title,prompt,model,model_id,include_image,output_type,enabled)
  select (s.value->>'id')::uuid,saved_id,(s.ordinality-1)::integer,btrim(s.value->>'title'),btrim(s.value->>'prompt'),s.value->>'model',(s.value->>'model_id')::uuid,(s.value->>'include_image')::boolean,s.value->>'output_type',coalesce((s.value->>'enabled')::boolean,true)
  from jsonb_array_elements(resolved) with ordinality s(value,ordinality);
  return saved_id;
end;
$$;

-- This bounded read deliberately uses SECURITY DEFINER: community users may
-- read only their configured caption chain, never arbitrary Studio chains/runs.
create function public.get_prompt_chain_for_surface(p_surface text,p_include_disabled boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_surface is null or p_surface not in ('humor_project','admin_panel') then raise exception 'Invalid surface' using errcode='22023'; end if;
  if (p_surface='admin_panel' or p_include_disabled) and not public.is_admin() and not public.prompt_studio_is_superadmin() then raise exception 'Admin access required' using errcode='42501'; end if;
  return (select jsonb_build_object('surface',a.surface,'id',c.id,'revision',c.revision,'name',c.name,'description',c.description,
    'steps',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'position',s.position,'title',s.title,'prompt',s.prompt,'model_id',s.model_id,'model',s.model,'include_image',s.include_image,'output_type',s.output_type,'enabled',s.enabled) order by s.position)
      from public.prompt_chain_steps s where s.chain_id=c.id and (s.enabled or p_include_disabled)),'[]'::jsonb))
    from public.prompt_chain_assignments a join public.prompt_chains c on c.id=a.chain_id where a.surface=p_surface);
end $$;
revoke all on function public.get_prompt_chain_for_surface(text,boolean) from public,anon;
grant execute on function public.get_prompt_chain_for_surface(text,boolean) to authenticated;

create function public.save_caption_chain(p_surface text,p_id uuid,p_revision integer,p_name text,p_description text,p_steps jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare bound uuid; saved uuid;
begin
  if not public.prompt_studio_is_superadmin() then raise exception 'Superadmin required' using errcode='42501'; end if;
  select chain_id into bound from public.prompt_chain_assignments where surface=p_surface for update;
  if bound is null or bound is distinct from p_id then raise exception 'Chain assignment changed' using errcode='40001'; end if;
  if jsonb_typeof(p_steps) is distinct from 'array' then raise exception 'Invalid steps' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(p_steps) s where coalesce((s->>'enabled')::boolean,true) and s->>'output_type' is distinct from 'text')
    or not coalesce((select (s->>'include_image')::boolean from jsonb_array_elements(p_steps) with ordinality x(s,n) where coalesce((s->>'enabled')::boolean,true) order by n limit 1),false)
  then raise exception 'Caption chains need a source image on the first active step and text outputs' using errcode='22023'; end if;
  saved := public.save_prompt_chain(p_id,p_revision,p_name,p_description,p_steps);
  update public.prompt_chain_assignments set updated_at=now() where surface=p_surface;
  return saved;
end $$;
revoke all on function public.save_caption_chain(text,uuid,integer,text,text,jsonb) from public,anon;
grant execute on function public.save_caption_chain(text,uuid,integer,text,text,jsonb) to authenticated;

alter table public.ai_caption_chain_runs drop constraint ai_caption_chain_runs_check;
alter table public.ai_caption_chain_runs add constraint ai_caption_chain_runs_check check (jsonb_typeof(steps)='array' and jsonb_array_length(steps)=step_count and pg_column_size(steps)<=2200000);
alter table public.ai_caption_chain_runs drop constraint ai_caption_chain_runs_step_count_check;
alter table public.ai_caption_chain_runs add constraint ai_caption_chain_runs_step_count_check check (step_count between 1 and 20);
CREATE OR REPLACE FUNCTION public.record_caption_chain_run(p_surface text, p_status text, p_duration_ms integer, p_steps jsonb, p_failure_phase text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := auth.uid();
  step jsonb;
  field text;
  step_index integer := 0;
  failed_steps integer := 0;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_surface = 'admin_panel' and not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_surface is null or p_surface not in ('humor_project','admin_panel')
    or p_status is null or p_status not in ('completed','failed')
    or p_duration_ms is null or p_duration_ms not between 0 and 600000
    or jsonb_typeof(p_steps) is distinct from 'array'
  then raise exception 'Invalid chain response run' using errcode = '22023'; end if;
  if jsonb_array_length(p_steps) not between 1 and 20 or pg_column_size(p_steps) > 2200000
    or (p_status = 'completed' and p_failure_phase is not null)
    or (p_status = 'failed' and (p_failure_phase is null or p_failure_phase not in ('chain_configuration','credentials','provider_request','provider_response','output_validation','unknown')))
  then raise exception 'Invalid chain response run' using errcode = '22023'; end if;

  for step in select value from jsonb_array_elements(p_steps) as entries(value) loop
    step_index := step_index + 1;
    if jsonb_typeof(step) is distinct from 'object'
      or not (step ?& array['index','position','title','model','modelName','provider','includeImage','status','response','durationMs'])
      or (step - array['index','position','title','model','modelName','provider','includeImage','status','response','durationMs']) <> '{}'::jsonb
      or jsonb_typeof(step->'index') is distinct from 'number' or step->>'index' <> step_index::text
      or jsonb_typeof(step->'position') is distinct from 'number' or step->>'position' !~ '^([1-9]|1[0-9]|20)$'
      or jsonb_typeof(step->'title') is distinct from 'string' or char_length(btrim(step->>'title')) not between 1 and 100
      or jsonb_typeof(step->'includeImage') is distinct from 'boolean'
      or jsonb_typeof(step->'status') is distinct from 'string' or step->>'status' not in ('not_run','completed','failed')
      or jsonb_typeof(step->'response') not in ('string','null')
      or char_length(step->>'response') > 100000
    then raise exception 'Invalid chain step response' using errcode = '22023'; end if;
    foreach field in array array['model','modelName','provider'] loop
      if jsonb_typeof(step->field) not in ('string','null')
        or (jsonb_typeof(step->field) = 'string' and char_length(step->>field) not between 1 and 100)
      then raise exception 'Invalid response model metadata' using errcode = '22023'; end if;
    end loop;
    if jsonb_typeof(step->'provider') = 'string' and step->>'provider' not in ('gemini','openai','grok','anthropic','openai_compatible') then
      raise exception 'Invalid response provider' using errcode = '22023';
    end if;
    if jsonb_typeof(step->'durationMs') is distinct from 'null' then
      if jsonb_typeof(step->'durationMs') is distinct from 'number' or step->>'durationMs' !~ '^(0|[1-9][0-9]{0,5})$' then
        raise exception 'Invalid response duration' using errcode = '22023';
      end if;
      if (step->>'durationMs')::integer > 120000 then raise exception 'Invalid response duration' using errcode = '22023'; end if;
    end if;
    if step->>'status' = 'completed' and (jsonb_typeof(step->'response') <> 'string' or jsonb_typeof(step->'durationMs') <> 'number') then
      raise exception 'Completed steps require a response and duration' using errcode = '22023';
    end if;
    if step->>'status' = 'not_run' and (step->'response' <> 'null'::jsonb or step->'durationMs' <> 'null'::jsonb) then
      raise exception 'Unexecuted steps cannot have responses' using errcode = '22023';
    end if;
    if step->>'status' = 'failed' then failed_steps := failed_steps + 1; end if;
    if p_status = 'completed' and step->>'status' <> 'completed' then
      raise exception 'Incomplete chain responses' using errcode = '22023';
    end if;
  end loop;
  if failed_steps > 1 then raise exception 'A sequential chain can fail at one step' using errcode = '22023'; end if;

  insert into public.ai_caption_chain_runs(user_id,surface,status,duration_ms,step_count,steps,failure_phase)
  values(caller,p_surface,p_status,p_duration_ms,step_index,p_steps,p_failure_phase);
end;
$function$;

revoke all on function public.save_prompt_chain(uuid,integer,text,text,jsonb),public.record_caption_chain_run(text,text,integer,jsonb,text) from public,anon;
grant execute on function public.save_prompt_chain(uuid,integer,text,text,jsonb),public.record_caption_chain_run(text,text,integer,jsonb,text) to authenticated;
commit;

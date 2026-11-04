-- Shared AI models for Prompt Studio. Additive: legacy auth and defaults stay intact.
begin;
alter table public.prompt_chain_steps add column model_id uuid references public.ai_models(id) on delete set null;
create index prompt_chain_steps_model_idx on public.prompt_chain_steps(model_id);
alter table public.prompt_chain_steps drop constraint prompt_chain_steps_model_check;
alter table public.prompt_chain_steps add constraint prompt_chain_steps_model_check
  check (char_length(model) between 1 and 100 and model ~ '^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$' and model not like '%://%');
update public.prompt_chain_steps s set model_id=m.id
from public.ai_models m where m.provider='gemini' and m.api_base_url is null and m.model_id=s.model;

create or replace function public.save_prompt_chain(p_id uuid,p_revision integer,p_name text,p_description text,p_steps jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare saved_id uuid; current_revision integer; step jsonb; selected_id uuid; selected_slug text; resolved jsonb := '[]'::jsonb;
begin
  if not public.prompt_studio_is_superadmin() then raise exception 'Superadmin required' using errcode='42501'; end if;
  if p_steps is null or jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) not between 1 and 20 then raise exception 'A chain needs 1-20 steps' using errcode='22023'; end if;
  -- Resolve trusted provider identifiers from the shared catalog. Legacy Gemini
  -- steps can still be saved by exact slug, without changing other applications.
  for step in select value from jsonb_array_elements(p_steps) loop
    selected_id := null;
    if nullif(step->>'model_id','') is not null then
      select id,model_id into selected_id,selected_slug from public.ai_models where id=(step->>'model_id')::uuid;
    else
      select id,model_id into selected_id,selected_slug from public.ai_models where provider='gemini' and model_id=step->>'model' and api_base_url is null;
    end if;
    if selected_id is null then raise exception 'Choose a registered model' using errcode='22023'; end if;
    resolved := resolved || jsonb_build_array(step || jsonb_build_object('model_id',selected_id,'model',selected_slug));
  end loop;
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
  insert into public.prompt_chain_steps(id,chain_id,position,title,prompt,model,model_id,include_image,output_type)
  select (s.value->>'id')::uuid,saved_id,(s.ordinality-1)::integer,btrim(s.value->>'title'),btrim(s.value->>'prompt'),s.value->>'model',(s.value->>'model_id')::uuid,(s.value->>'include_image')::boolean,s.value->>'output_type'
  from jsonb_array_elements(resolved) with ordinality s(value,ordinality);
  return saved_id;
end;
$$;

revoke all on function public.save_prompt_chain(uuid,integer,text,text,jsonb) from public,anon;
grant execute on function public.save_prompt_chain(uuid,integer,text,text,jsonb) to authenticated;
commit;

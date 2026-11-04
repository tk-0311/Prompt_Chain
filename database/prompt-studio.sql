-- Prompt Studio: run against the existing Humor Project Supabase database.
begin;
alter table public.profiles add column if not exists is_superadmin boolean not null default false;
-- Authorized migration: existing admins become superadmins; normal users remain false.
update public.profiles set is_superadmin = true where role = 'admin';
revoke insert (is_superadmin), update (is_superadmin) on public.profiles from anon, authenticated;
grant select (is_superadmin) on public.profiles to authenticated;

create function public.prompt_studio_is_superadmin() returns boolean language sql stable security invoker set search_path = '' as $$
  select exists(select 1 from public.profiles where user_id = (select auth.uid()) and is_superadmin is true);
$$;
revoke all on function public.prompt_studio_is_superadmin() from public, anon;
grant execute on function public.prompt_studio_is_superadmin() to authenticated;

create table public.prompt_chains (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  description text not null default '' check (char_length(description) <= 1000),
  revision integer not null default 1 check (revision > 0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index prompt_chains_updated_idx on public.prompt_chains (updated_at desc);
create index prompt_chains_creator_idx on public.prompt_chains (created_by);
create table public.prompt_chain_steps (
  id uuid primary key default gen_random_uuid(),
  chain_id uuid not null references public.prompt_chains(id) on delete cascade,
  position integer not null check (position between 0 and 19),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  prompt text not null check (char_length(btrim(prompt)) between 1 and 12000),
  model text not null check (model ~ '^gemini-[a-zA-Z0-9._-]{1,95}$'),
  include_image boolean not null default false,
  output_type text not null default 'text' check (output_type in ('text','image')),
  unique (chain_id,position)
);
create table public.prompt_chain_runs (
  id uuid primary key default gen_random_uuid(),
  chain_id uuid references public.prompt_chains(id) on delete set null,
  chain_name text not null, chain_revision integer not null,
  steps jsonb not null check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) between 1 and 20),
  input_text text not null default '' check (char_length(input_text) <= 10000),
  input_media jsonb not null default '[]' check (jsonb_typeof(input_media) = 'array'),
  status text not null default 'queued' check (status in ('queued','running','completed','failed')),
  next_step integer not null default 0 check (next_step between 0 and 20),
  error text, lease_token uuid, lease_expires_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index prompt_chain_runs_chain_idx on public.prompt_chain_runs (chain_id,created_at desc);
create index prompt_chain_runs_created_idx on public.prompt_chain_runs (created_at desc);
create index prompt_chain_runs_creator_idx on public.prompt_chain_runs (created_by);
create table public.prompt_chain_run_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.prompt_chain_runs(id) on delete cascade,
  position integer not null check (position between 0 and 19),
  title text not null, model text not null, text text not null default '' check (char_length(text) <= 100000),
  media jsonb not null default '[]' check (jsonb_typeof(media) = 'array'),
  duration_ms integer not null check (duration_ms >= 0), created_at timestamptz not null default now(),
  unique (run_id,position)
);

alter table public.prompt_chains enable row level security;
alter table public.prompt_chain_steps enable row level security;
alter table public.prompt_chain_runs enable row level security;
alter table public.prompt_chain_run_steps enable row level security;
revoke all on public.prompt_chains, public.prompt_chain_steps, public.prompt_chain_runs, public.prompt_chain_run_steps from anon, authenticated;
grant select, insert, update, delete on public.prompt_chains, public.prompt_chain_steps, public.prompt_chain_runs, public.prompt_chain_run_steps to authenticated;
create policy prompt_chains_superadmin on public.prompt_chains for all to authenticated using ((select public.prompt_studio_is_superadmin())) with check ((select public.prompt_studio_is_superadmin()));
create policy prompt_chain_steps_superadmin on public.prompt_chain_steps for all to authenticated using ((select public.prompt_studio_is_superadmin())) with check ((select public.prompt_studio_is_superadmin()));
create policy prompt_chain_runs_superadmin on public.prompt_chain_runs for all to authenticated using ((select public.prompt_studio_is_superadmin())) with check ((select public.prompt_studio_is_superadmin()));
create policy prompt_chain_outputs_superadmin on public.prompt_chain_run_steps for all to authenticated using ((select public.prompt_studio_is_superadmin())) with check ((select public.prompt_studio_is_superadmin()));

create function public.save_prompt_chain(p_id uuid,p_revision integer,p_name text,p_description text,p_steps jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare saved_id uuid; current_revision integer;
begin
  if not public.prompt_studio_is_superadmin() then raise exception 'Superadmin required' using errcode='42501'; end if;
  if p_steps is null or jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) not between 1 and 20 then raise exception 'A chain needs 1-20 steps' using errcode='22023'; end if;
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
  insert into public.prompt_chain_steps(id,chain_id,position,title,prompt,model,include_image,output_type)
  select (s.value->>'id')::uuid,saved_id,(s.ordinality-1)::integer,btrim(s.value->>'title'),btrim(s.value->>'prompt'),s.value->>'model',(s.value->>'include_image')::boolean,s.value->>'output_type'
  from jsonb_array_elements(p_steps) with ordinality s(value,ordinality);
  return saved_id;
end;
$$;

create function public.claim_prompt_chain_step(p_run_id uuid,p_retry boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r public.prompt_chain_runs; token uuid := gen_random_uuid();
begin
  if not public.prompt_studio_is_superadmin() then raise exception 'Superadmin required' using errcode='42501'; end if;
  select * into r from public.prompt_chain_runs where id=p_run_id for update;
  if not found then raise exception 'Run not found' using errcode='P0002'; end if;
  if r.status='completed' then raise exception 'Run already complete' using errcode='22023'; end if;
  if r.status='failed' and not p_retry then raise exception 'Retry required' using errcode='22023'; end if;
  if r.lease_token is not null and r.lease_expires_at > now() then raise exception 'A step is already running' using errcode='55P03'; end if;
  if r.lease_token is not null and not p_retry then raise exception 'The last request was interrupted. Retry this step.' using errcode='22023'; end if;
  update public.prompt_chain_runs set status='running',error=null,lease_token=token,lease_expires_at=now()+interval '90 seconds',updated_at=now() where id=p_run_id returning * into r;
  return to_jsonb(r);
end;
$$;
create function public.finish_prompt_chain_step(p_run_id uuid,p_token uuid,p_output jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare r public.prompt_chain_runs;
begin
  if not public.prompt_studio_is_superadmin() then raise exception 'Superadmin required' using errcode='42501'; end if;
  select * into r from public.prompt_chain_runs where id=p_run_id for update;
  if not found or r.lease_token is distinct from p_token or r.status <> 'running' then raise exception 'Run lease changed' using errcode='40001'; end if;
  insert into public.prompt_chain_run_steps(run_id,position,title,model,text,media,duration_ms)
  values(p_run_id,r.next_step,r.steps->r.next_step->>'title',r.steps->r.next_step->>'model',p_output->>'text',p_output->'media',(p_output->>'duration_ms')::integer);
  update public.prompt_chain_runs set next_step=next_step+1,status=case when next_step+1>=jsonb_array_length(steps) then 'completed' else 'running' end,lease_token=null,lease_expires_at=null,updated_at=now() where id=p_run_id;
end;
$$;
revoke all on function public.save_prompt_chain(uuid,integer,text,text,jsonb),public.claim_prompt_chain_step(uuid,boolean),public.finish_prompt_chain_step(uuid,uuid,jsonb) from public,anon;
grant execute on function public.save_prompt_chain(uuid,integer,text,text,jsonb),public.claim_prompt_chain_step(uuid,boolean),public.finish_prompt_chain_step(uuid,uuid,jsonb) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('prompt-chain-media','prompt-chain-media',false,10485760,array['image/png','image/jpeg','image/webp'])
on conflict(id) do nothing;
create policy prompt_studio_media_read on storage.objects for select to authenticated using(bucket_id='prompt-chain-media' and (select public.prompt_studio_is_superadmin()));
create policy prompt_studio_media_insert on storage.objects for insert to authenticated with check(bucket_id='prompt-chain-media' and (select public.prompt_studio_is_superadmin()));
create policy prompt_studio_media_delete on storage.objects for delete to authenticated using(bucket_id='prompt-chain-media' and (select public.prompt_studio_is_superadmin()));
commit;

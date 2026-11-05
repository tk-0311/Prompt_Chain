begin;
alter table public.prompt_chain_runs add column display_name text check(char_length(display_name) between 1 and 100),
  add column notes text not null default '' check(char_length(notes)<=5000),
  add column edit_revision integer not null default 1 check(edit_revision>0);
create function private.prompt_chain_run_revision() returns trigger language plpgsql set search_path='' as $$
begin new.edit_revision:=case when tg_op='INSERT' then 1 else old.edit_revision+1 end; return new; end; $$;
revoke all on function private.prompt_chain_run_revision() from public,anon,authenticated;
create trigger prompt_chain_run_revision before insert or update on public.prompt_chain_runs
for each row execute function private.prompt_chain_run_revision();

create function public.update_prompt_chain_run(p_id uuid,p_revision integer,p_name text,p_input text,p_notes text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare r public.prompt_chain_runs%rowtype;
begin
  if not coalesce(public.prompt_studio_is_superadmin(),false) then raise exception 'Superadmin required' using errcode='42501'; end if;
  if p_revision is null or p_revision<1 or p_name is null or char_length(btrim(p_name)) not between 1 and 100
    or p_input is null or char_length(p_input)>10000 or p_notes is null or char_length(p_notes)>5000 then
    raise exception 'Invalid run fields' using errcode='22023'; end if;
  select * into r from public.prompt_chain_runs where id=p_id for update;
  if not found then raise exception 'Run not found' using errcode='P0002'; end if;
  if r.edit_revision<>p_revision then raise exception 'Run changed' using errcode='40001'; end if;
  if r.lease_token is not null and r.lease_expires_at>now() then raise exception 'A step is running' using errcode='55P03'; end if;
  if r.input_text is distinct from p_input and (r.status<>'queued' or r.next_step<>0
    or exists(select 1 from public.prompt_chain_run_steps where run_id=r.id)) then
    raise exception 'Create a new run to change input after execution' using errcode='22023'; end if;
  update public.prompt_chain_runs set display_name=btrim(p_name),input_text=p_input,notes=btrim(p_notes),updated_at=now() where id=r.id;
  return r.id;
end; $$;
create function public.delete_prompt_chain_run(p_id uuid,p_revision integer)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.prompt_chain_runs%rowtype;
begin
  if not coalesce(public.prompt_studio_is_superadmin(),false) then raise exception 'Superadmin required' using errcode='42501'; end if;
  if p_revision is null or p_revision<1 then raise exception 'Invalid revision' using errcode='22023'; end if;
  select * into r from public.prompt_chain_runs where id=p_id for update;
  if not found then return false; end if;
  if r.edit_revision<>p_revision then raise exception 'Run changed' using errcode='40001'; end if;
  if r.lease_token is not null and r.lease_expires_at>now() then raise exception 'A step is running' using errcode='55P03'; end if;
  delete from public.prompt_chain_runs where id=r.id;
  return true;
end; $$;
revoke all on function public.update_prompt_chain_run(uuid,integer,text,text,text),public.delete_prompt_chain_run(uuid,integer) from public,anon;
grant execute on function public.update_prompt_chain_run(uuid,integer,text,text,text),public.delete_prompt_chain_run(uuid,integer) to authenticated;
commit;

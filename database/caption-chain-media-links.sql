begin;
-- The chain identity/name/revision are snapshots, so deleting a chain retains
-- its media associations. One caption draft may be reused by several chains.
create table public.prompt_chain_caption_media (
  id uuid primary key default gen_random_uuid(),
  chain_id uuid not null,
  chain_name text not null check(char_length(chain_name) between 1 and 100),
  chain_revision integer not null check(chain_revision>0),
  caption_draft_id uuid not null references public.caption_drafts(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(chain_id,caption_draft_id)
);
create index prompt_chain_caption_media_draft_idx on public.prompt_chain_caption_media(caption_draft_id);
create index prompt_chain_caption_media_creator_idx on public.prompt_chain_caption_media(created_by);
create index prompt_chain_caption_media_page_idx on public.prompt_chain_caption_media(chain_id,created_at desc,id desc);
alter table public.prompt_chain_caption_media enable row level security;
revoke all on public.prompt_chain_caption_media from public,anon,authenticated;
grant select on public.prompt_chain_caption_media to authenticated;
grant insert(chain_id,chain_name,chain_revision,caption_draft_id,created_by) on public.prompt_chain_caption_media to authenticated;
create policy prompt_chain_caption_media_read on public.prompt_chain_caption_media for select to authenticated
using ((select public.prompt_studio_is_superadmin()));
create policy prompt_chain_caption_media_insert on public.prompt_chain_caption_media for insert to authenticated
with check ((select public.prompt_studio_is_superadmin()) and created_by=(select auth.uid())
  and exists(select 1 from public.caption_drafts d where d.id=caption_draft_id and d.user_id=(select auth.uid())));

create function public.link_prompt_chain_caption_media(p_chain_id uuid,p_chain_name text,p_chain_revision integer,p_draft_id uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not public.prompt_studio_is_superadmin() then raise exception 'Superadmin access required' using errcode='42501'; end if;
  insert into public.prompt_chain_caption_media(chain_id,chain_name,chain_revision,caption_draft_id,created_by)
  values(p_chain_id,p_chain_name,p_chain_revision,p_draft_id,auth.uid())
  on conflict(chain_id,caption_draft_id) do nothing;
end; $$;
revoke all on function public.link_prompt_chain_caption_media(uuid,text,integer,uuid) from public,anon;
grant execute on function public.link_prompt_chain_caption_media(uuid,text,integer,uuid) to authenticated;
commit;

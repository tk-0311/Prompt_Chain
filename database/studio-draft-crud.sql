-- Shared drafts remain in caption_drafts; Studio administration uses the flag.
begin;
alter table public.caption_drafts add column edit_revision integer not null default 1 check(edit_revision>0);
grant select(edit_revision) on public.caption_drafts to authenticated;

create function private.caption_draft_edit_revision() returns trigger
language plpgsql set search_path='' as $$
begin
  new.edit_revision:=case when tg_op='INSERT' then 1 else old.edit_revision+1 end;
  return new;
end; $$;
revoke all on function private.caption_draft_edit_revision() from public,anon,authenticated;
create trigger caption_drafts_edit_revision before insert or update on public.caption_drafts
for each row execute function private.caption_draft_edit_revision();

-- Cross-owner administration is confined to private functions with explicit
-- flag checks. Clients receive no general UPDATE or DELETE table privileges.
create function private.studio_update_caption_draft(p_draft_id uuid,p_expected_revision integer,
  p_captions text[],p_style text,p_prompt text,p_model text,p_image_path text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare draft public.caption_drafts%rowtype;
begin
  if auth.uid() is null or not coalesce(public.prompt_studio_is_superadmin(),false) then
    raise exception 'Superadmin access required' using errcode='42501';
  end if;
  if p_expected_revision is null or p_expected_revision<1
    or not coalesce(public.valid_caption_draft_options(p_captions),false)
    or p_style is null or not ((cardinality(p_captions)=9 and p_style='mixed')
      or (cardinality(p_captions)=3 and p_style in ('dry','wholesome','absurd')))
    or p_prompt is null or char_length(btrim(p_prompt)) not between 1 and 3000
    or p_model is null or char_length(btrim(p_model)) not between 1 and 100
    or (p_image_path is not null and char_length(p_image_path) not between 1 and 200)
  then raise exception 'Invalid draft fields' using errcode='22023'; end if;
  -- Lock a replacement file before the draft, matching admin image operations.
  if p_image_path is not null then
    perform id from storage.objects where bucket_id='caption-images' and name=p_image_path
      and archived_at is null and not coalesce(is_delete_marker,false)
      and metadata->>'mimetype' in ('image/jpeg','image/png','image/webp')
      and (metadata->>'size')::bigint between 1 and 3145728 for share;
    if not found then raise exception 'Choose an available caption photo' using errcode='22023'; end if;
  end if;
  select * into draft from public.caption_drafts where id=p_draft_id for update;
  if not found then raise exception 'Draft unavailable' using errcode='P0002'; end if;
  if draft.edit_revision<>p_expected_revision then
    raise exception 'This draft changed in another editor' using errcode='40001';
  end if;
  if cardinality(p_captions)<>cardinality(draft.captions) then
    raise exception 'Keep the existing number of caption options' using errcode='22023';
  end if;
  -- Reject duplicate identities even when changing only the image. The shared
  -- legacy relinking tools retain their separate non-destructive behavior.
  perform pg_advisory_xact_lock(hashtextextended('caption-draft:'||private.caption_result_key(draft.user_id,coalesce(p_image_path,draft.image_path),p_style,p_captions),0));
  if exists(select 1 from public.caption_drafts d where d.id<>draft.id
      and d.content_key=private.caption_result_key(draft.user_id,coalesce(p_image_path,draft.image_path),p_style,p_captions)) then
    raise exception 'These caption options already exist for this photo' using errcode='23505';
  end if;
  update public.caption_drafts set captions=array(select btrim(option) from unnest(p_captions) with ordinality as options(option,position) order by position),
    style=p_style,prompt=btrim(p_prompt),model=btrim(p_model),image_path=coalesce(p_image_path,draft.image_path)
    where id=draft.id;
  return draft.id;
end; $$;

create function public.studio_update_caption_draft(p_draft_id uuid,p_expected_revision integer,
  p_captions text[],p_style text,p_prompt text,p_model text,p_image_path text default null)
returns uuid language sql security invoker set search_path='' as $$
 select private.studio_update_caption_draft(p_draft_id,p_expected_revision,p_captions,p_style,p_prompt,p_model,p_image_path);
$$;
create function private.studio_delete_caption_draft(p_draft_id uuid,p_expected_revision integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare revision integer;
begin
  if auth.uid() is null or not coalesce(public.prompt_studio_is_superadmin(),false) then
    raise exception 'Superadmin access required' using errcode='42501';
  end if;
  if p_expected_revision is null or p_expected_revision<1 then
    raise exception 'Invalid draft revision' using errcode='22023';
  end if;
  select edit_revision into revision from public.caption_drafts where id=p_draft_id for update;
  if not found then return false; end if;
  if revision<>p_expected_revision then raise exception 'This draft changed in another editor' using errcode='40001'; end if;
  delete from public.caption_drafts where id=p_draft_id;
  return true;
end; $$;
create function public.studio_delete_caption_draft(p_draft_id uuid,p_expected_revision integer)
returns boolean language sql security invoker set search_path='' as $$
 select private.studio_delete_caption_draft(p_draft_id,p_expected_revision);
$$;
revoke all on function private.studio_update_caption_draft(uuid,integer,text[],text,text,text,text),
 public.studio_update_caption_draft(uuid,integer,text[],text,text,text,text),
 private.studio_delete_caption_draft(uuid,integer),public.studio_delete_caption_draft(uuid,integer) from public,anon;
grant execute on function private.studio_update_caption_draft(uuid,integer,text[],text,text,text,text),
 public.studio_update_caption_draft(uuid,integer,text[],text,text,text,text),
 private.studio_delete_caption_draft(uuid,integer),public.studio_delete_caption_draft(uuid,integer) to authenticated;
commit;

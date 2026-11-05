-- Superadmins can publish any shared draft while preserving its creator.
-- The existing owner-only publishing RPC used by the other apps is unchanged.
begin;
create function private.studio_publish_caption_draft(p_draft_id uuid,p_choice_index integer,p_expected_revision integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare draft public.caption_drafts%rowtype; published uuid; selected_style text; fingerprint text;
begin
  if auth.uid() is null or not coalesce(public.prompt_studio_is_superadmin(),false) then
    raise exception 'Superadmin access required' using errcode='42501';
  end if;
  if p_choice_index is null or p_choice_index not between 0 and 8
    or p_expected_revision is null or p_expected_revision<1 then
    raise exception 'Invalid caption selection' using errcode='22023';
  end if;
  select * into draft from public.caption_drafts where id=p_draft_id for update;
  if not found then raise exception 'Draft unavailable' using errcode='P0002'; end if;
  if p_choice_index>=cardinality(draft.captions) then raise exception 'Invalid caption selection' using errcode='22023'; end if;
  if draft.published_generation_id is not null then
    -- Retrying the same publication is safe, including a lost HTTP response.
    if draft.selected_index is distinct from p_choice_index then
      raise exception 'This draft already has a different published selection' using errcode='40001';
    end if;
    return draft.published_generation_id;
  end if;
  if draft.edit_revision<>p_expected_revision then
    raise exception 'This draft changed before publication' using errcode='40001';
  end if;
  perform id from storage.objects where bucket_id='caption-images' and name=draft.image_path
    and archived_at is null and not coalesce(is_delete_marker,false)
    and metadata->>'mimetype' in ('image/png','image/jpeg','image/webp')
    and (metadata->>'size')::bigint between 1 and 3145728;
  if not found then raise exception 'The draft photo is unavailable' using errcode='22023'; end if;
  selected_style:=case when draft.style='mixed' then (array['dry','wholesome','absurd'])[p_choice_index/3+1] else draft.style end;
  fingerprint:=private.caption_result_key(draft.user_id,draft.image_path,selected_style,array[draft.captions[p_choice_index+1]]);
  perform pg_advisory_xact_lock(hashtextextended('caption-published:'||fingerprint,0));
  select id into published from public.ai_generations where user_id=draft.user_id and content_key=fingerprint;
  if published is null then
    insert into public.ai_generations(user_id,situation,prompt,caption,style,model,image_path)
    values(draft.user_id,'A photo shared for a caption.',draft.prompt,draft.captions[p_choice_index+1],selected_style,draft.model,draft.image_path)
    on conflict(content_key) where content_key is not null do nothing returning id into published;
    if published is null then select id into published from public.ai_generations where user_id=draft.user_id and content_key=fingerprint; end if;
  end if;
  update public.caption_drafts set published_generation_id=published,selected_index=p_choice_index where id=draft.id;
  return published;
end; $$;
create function public.studio_publish_caption_draft(p_draft_id uuid,p_choice_index integer,p_expected_revision integer)
returns uuid language sql security invoker set search_path='' as $$
  select private.studio_publish_caption_draft(p_draft_id,p_choice_index,p_expected_revision);
$$;
revoke all on function private.studio_publish_caption_draft(uuid,integer,integer),public.studio_publish_caption_draft(uuid,integer,integer) from public,anon;
grant execute on function private.studio_publish_caption_draft(uuid,integer,integer),public.studio_publish_caption_draft(uuid,integer,integer) to authenticated;
commit;

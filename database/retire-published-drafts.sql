-- Publishing consumes the draft. Receipts retain only retry/quota metadata,
-- never unselected captions. Shared photos and published captions stay intact.
begin;
create table private.caption_publication_receipts (
  draft_id uuid primary key,
  draft_owner uuid not null references auth.users(id) on delete cascade,
  generation_id uuid references public.ai_generations(id) on delete set null,
  selected_index smallint check(selected_index between 0 and 8),
  draft_created_at timestamptz not null,
  published_at timestamptz not null default now()
);
create index caption_publication_receipts_owner_day_idx on private.caption_publication_receipts(draft_owner,draft_created_at);
create index caption_publication_receipts_generation_idx on private.caption_publication_receipts(generation_id);
alter table private.caption_publication_receipts enable row level security;
revoke all on private.caption_publication_receipts from public,anon,authenticated;

create table public.prompt_chain_published_media (
  id uuid primary key default gen_random_uuid(),
  chain_id uuid not null,
  chain_name text not null,
  chain_revision integer not null,
  generation_id uuid not null references public.ai_generations(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(chain_id,generation_id)
);
create index prompt_chain_published_media_generation_idx on public.prompt_chain_published_media(generation_id);
create index prompt_chain_published_media_creator_idx on public.prompt_chain_published_media(created_by);
create index prompt_chain_published_media_page_idx on public.prompt_chain_published_media(chain_id,created_at desc,id desc);
alter table public.prompt_chain_published_media enable row level security;
revoke all on public.prompt_chain_published_media from public,anon,authenticated;
grant select on public.prompt_chain_published_media to authenticated;
create policy prompt_chain_published_media_read on public.prompt_chain_published_media for select to authenticated
using ((select public.prompt_studio_is_superadmin()));

create function private.retire_published_caption_drafts(p_generation_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare post public.ai_generations%rowtype; draft public.caption_drafts%rowtype; choice integer;
begin
  select * into post from public.ai_generations where id=p_generation_id;
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('caption-publish-owner:'||post.user_id::text,0));
  for draft in select d.* from public.caption_drafts d where d.published_generation_id=post.id
    or (d.user_id=post.user_id and d.image_path=post.image_path and exists(
      select 1 from unnest(d.captions) with ordinality as options(caption,position)
      where lower(btrim(caption))=lower(btrim(post.caption))
        and (case when d.style='mixed' then (array['dry','wholesome','absurd'])[((position-1)/3+1)::integer] else d.style end)=post.style))
    order by d.id for update
  loop
    select (position-1)::integer into choice from unnest(draft.captions) with ordinality as options(caption,position)
      where lower(btrim(caption))=lower(btrim(post.caption))
        and (case when draft.style='mixed' then (array['dry','wholesome','absurd'])[((position-1)/3+1)::integer] else draft.style end)=post.style limit 1;
    insert into private.caption_publication_receipts(draft_id,draft_owner,generation_id,selected_index,draft_created_at)
    values(draft.id,draft.user_id,post.id,coalesce(draft.selected_index,choice),draft.created_at) on conflict(draft_id) do nothing;
    insert into public.prompt_chain_published_media(chain_id,chain_name,chain_revision,generation_id,created_by,created_at)
      select chain_id,chain_name,chain_revision,post.id,created_by,created_at from public.prompt_chain_caption_media where caption_draft_id=draft.id
      on conflict(chain_id,generation_id) do nothing;
    delete from public.caption_drafts where id=draft.id;
  end loop;
end; $$;
-- Updated publishing entry points are appended below.
revoke all on function private.retire_published_caption_drafts(uuid) from public,anon,authenticated;

create function private.caption_publication_owner_lock() returns trigger
language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('caption-publish-owner:'||new.user_id::text,0));
  return new;
end; $$;
create function private.caption_publication_cleanup() returns trigger
language plpgsql security definer set search_path='' as $$
begin perform private.retire_published_caption_drafts(new.id); return new; end; $$;
revoke all on function private.caption_publication_owner_lock(),private.caption_publication_cleanup() from public,anon,authenticated;
create trigger ai_generations_publication_lock before insert on public.ai_generations for each row execute function private.caption_publication_owner_lock();
create trigger ai_generations_consume_drafts after insert on public.ai_generations for each row execute function private.caption_publication_cleanup();

create function private.caption_draft_daily_usage(p_user uuid) returns bigint
language sql stable set search_path='' as $$
  select (select count(*) from public.caption_drafts where user_id=p_user and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')
    +(select count(*) from private.caption_publication_receipts where draft_owner=p_user and draft_created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC');
$$;
revoke all on function private.caption_draft_daily_usage(uuid) from public,anon,authenticated;

create or replace function public.claim_caption_attempt() returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  return private.caption_draft_daily_usage(auth.uid())<10;
end; $$;
create or replace function public.enforce_successful_caption_quota() returns trigger
language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid();
begin
  if caller is null or new.user_id<>caller then raise exception 'Authentication required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text,0));
  if private.caption_draft_daily_usage(caller)>=10 then raise exception 'Daily caption limit reached' using errcode='P0001'; end if;
  return new;
end; $$;
CREATE OR REPLACE FUNCTION public.publish_caption_choice(draft_id uuid, choice_index integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 caller uuid := auth.uid();
 draft public.caption_drafts%rowtype;
 published uuid;
 selected_style text;
 fingerprint text;
begin
 if caller is null then
   raise exception 'Authentication required' using errcode = '42501';
 end if;
 if choice_index is null or choice_index < 0 or choice_index > 8 then
   raise exception 'Invalid caption selection' using errcode = '22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('caption-publish-owner:'||caller::text,0));
 select r.generation_id into published from private.caption_publication_receipts r where r.draft_id=publish_caption_choice.draft_id and r.draft_owner=caller;
 if found then
   if published is null then raise exception 'Published caption unavailable' using errcode='P0002'; end if;
   return published;
 end if;
 select * into draft from public.caption_drafts
 where id = draft_id and user_id = caller for update;
 if not found then
   raise exception 'Draft unavailable' using errcode = '42501';
 end if;
 if choice_index >= cardinality(draft.captions) then
   raise exception 'Invalid caption selection' using errcode = '22023';
 end if;
 if draft.published_generation_id is not null then perform private.retire_published_caption_drafts(draft.published_generation_id); return draft.published_generation_id; end if;
 if not private.can_use_caption_image(draft.image_path) then
   raise exception 'Invalid image owner' using errcode = '42501';
 end if;
 selected_style := case when draft.style = 'mixed'
   then (array['dry', 'wholesome', 'absurd'])[choice_index / 3 + 1]
   else draft.style end;
 fingerprint := private.caption_result_key(caller,draft.image_path,selected_style,array[draft.captions[choice_index+1]]);
 perform pg_advisory_xact_lock(hashtextextended('caption-published:'||fingerprint,0));
 select id into published from public.ai_generations where user_id=caller and content_key=fingerprint;
 if published is null then
 insert into public.ai_generations(user_id, situation, prompt, caption, style, model, image_path)
 values(caller, 'A photo shared for a caption.', draft.prompt, draft.captions[choice_index + 1], selected_style, draft.model, draft.image_path)
 on conflict(content_key) where content_key is not null do nothing returning id into published;
 if published is null then select id into published from public.ai_generations where user_id=caller and content_key=fingerprint; end if;
 end if;
 perform private.retire_published_caption_drafts(published);
 return published;
end
$function$;

CREATE OR REPLACE FUNCTION private.studio_publish_caption_draft(p_draft_id uuid, p_choice_index integer, p_expected_revision integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare draft public.caption_drafts%rowtype; published uuid; selected_style text; fingerprint text; owner_id uuid; receipt private.caption_publication_receipts%rowtype;
begin
  if auth.uid() is null or not coalesce(public.prompt_studio_is_superadmin(),false) then
    raise exception 'Superadmin access required' using errcode='42501';
  end if;
  if p_choice_index is null or p_choice_index not between 0 and 8
    or p_expected_revision is null or p_expected_revision<1 then
    raise exception 'Invalid caption selection' using errcode='22023';
  end if;
  select user_id into owner_id from public.caption_drafts where id=p_draft_id;
  if owner_id is null then select draft_owner into owner_id from private.caption_publication_receipts where draft_id=p_draft_id; end if;
  if owner_id is null then raise exception 'Draft unavailable' using errcode='P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended('caption-publish-owner:'||owner_id::text,0));
  select * into receipt from private.caption_publication_receipts where draft_id=p_draft_id;
  if found then
    if receipt.generation_id is null then raise exception 'Published caption unavailable' using errcode='P0002'; end if;
    if receipt.selected_index is distinct from p_choice_index then raise exception 'This draft already has a published selection' using errcode='40001'; end if;
    return receipt.generation_id;
  end if;
  select * into draft from public.caption_drafts where id=p_draft_id for update;
  if not found then raise exception 'Draft unavailable' using errcode='P0002'; end if;
  if p_choice_index>=cardinality(draft.captions) then raise exception 'Invalid caption selection' using errcode='22023'; end if;
  if draft.published_generation_id is not null then
    -- Retrying the same publication is safe, including a lost HTTP response.
    if draft.selected_index is distinct from p_choice_index then
      raise exception 'This draft already has a different published selection' using errcode='40001';
    end if;
    perform private.retire_published_caption_drafts(draft.published_generation_id);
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
  perform private.retire_published_caption_drafts(published);
  return published;
end; $function$;

CREATE OR REPLACE FUNCTION public.admin_create_image_generation(p_user_id uuid, p_caption text, p_situation text, p_style text, p_model text, p_prompt text, p_image_path text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := auth.uid();
  saved_id uuid;
  fingerprint text;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  if p_user_id is null
    or p_caption is null
    or char_length(btrim(p_caption)) not between 1 and 280
    or p_situation is null
    or char_length(btrim(p_situation)) not between 1 and 500
    or p_style is null
    or p_style not in ('dry', 'absurd', 'wholesome')
    or p_model is null
    or char_length(btrim(p_model)) not between 1 and 100
    or p_prompt is null
    or char_length(p_prompt) not between 1 and 3000
    or p_image_path is null
    or char_length(p_image_path) not between 1 and 200
    or storage.extension(p_image_path) not in ('jpg', 'png', 'webp')
    or not exists (
      select 1
      from storage.objects
      where bucket_id = 'caption-images'
        and name = p_image_path
    )
    or not exists (
      select 1 from public.profiles where user_id = p_user_id
    )
  then
    raise exception 'Invalid image caption details' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('caption-publish-owner:'||p_user_id::text,0));
  fingerprint := private.caption_result_key(p_user_id,p_image_path,p_style,array[btrim(p_caption)]);
  perform pg_advisory_xact_lock(hashtextextended('caption-published:'||fingerprint,0));
  select id into saved_id from public.ai_generations where user_id=p_user_id and content_key=fingerprint;
  if saved_id is not null then perform private.retire_published_caption_drafts(saved_id); return saved_id; end if;

  insert into public.ai_generations (
    user_id, situation, prompt, caption, style, model, image_path
  )
  values (
    p_user_id,
    btrim(p_situation),
    p_prompt,
    btrim(p_caption),
    p_style,
    btrim(p_model),
    p_image_path
  )
  on conflict(content_key) where content_key is not null do nothing
  returning id into saved_id;
  if saved_id is null then select id into saved_id from public.ai_generations where user_id=p_user_id and content_key=fingerprint; end if;

  perform private.retire_published_caption_drafts(saved_id);
  return saved_id;
end;
$function$;

-- Retire previously published drafts using the same atomic cleanup path.
do $$ declare post_id uuid; begin
  for post_id in select distinct published_generation_id from public.caption_drafts where published_generation_id is not null loop
    perform private.retire_published_caption_drafts(post_id);
  end loop;
end; $$;
commit;

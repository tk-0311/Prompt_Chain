begin;

CREATE OR REPLACE FUNCTION private.admin_image_linked_records(p_image_id uuid, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare image jsonb; bucket text; object_name text; suffix text; encoded_suffix text; result jsonb;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_image_id is null or p_offset is null or p_offset < 0 or p_offset > 1000000 then
    raise exception 'Invalid image reference page' using errcode = '22023';
  end if;
  image := private.admin_storage_images('caption-images', '', 0, p_image_id);
  if image is null then return null; end if;
  bucket := image->>'bucket'; object_name := image->>'name';
  suffix := '/' || bucket || '/' || object_name;
  encoded_suffix := '/' || replace(bucket || '/' || object_name, ' ', '%20');
  -- Match the same four reference sources and URL forms as the deletion guard.
  with legacy_records as (
    select 'caption'::text as kind, g.id, coalesce(nullif(btrim(p.username), ''), 'Unknown creator') as creator,
      g.created_at, 'Published'::text as status, g.caption as content, g.style,
      null::jsonb as captions, g.id as published_id, false as truncated
    from public.ai_generations g left join public.profiles p on p.user_id = g.user_id
    where bucket = 'caption-images' and g.image_path = object_name
    union all
    select 'draft', d.id, coalesce(nullif(btrim(p.username), ''), 'Unknown creator'), d.created_at,
      case when d.published_generation_id is null then 'Unpublished draft' else 'Published draft' end,
      null, d.style, to_jsonb(d.captions), d.published_generation_id, false
    from public.caption_drafts d left join public.profiles p on p.user_id = d.user_id
    where bucket = 'caption-images' and d.image_path = object_name
    union all
    select 'profile', p.user_id, coalesce(nullif(btrim(p.username), ''), 'Unknown creator'), p.created_at,
      'Profile photo', coalesce(nullif(btrim(p.username), ''), 'Unknown creator'), null, null, null, false
    from public.profiles p where private.image_reference_matches(p.profile_image,bucket,object_name,p_image_id)
    union all
    select 'post', post.id, coalesce(nullif(btrim(p.username), ''), 'Unknown creator'), post.created_at,
      'Published', left(coalesce(post.content, ''), 10000), null, null, null, coalesce(char_length(post.content) > 10000, false)
    from public.posts post left join public.profiles p on p.user_id = post.user_id
    where private.image_reference_matches(post.image_src,bucket,object_name,p_image_id)
  ), records as (
    select legacy_records.*,null::integer as position from legacy_records
    union all
    select 'chain_run',r.id,coalesce(nullif(btrim(p.username),''),'Unknown creator'),r.created_at,
      'Prompt Studio input',case when public.prompt_studio_is_superadmin() then r.chain_name else 'Superadmin access required to view this run.' end,
      null,null,null,false,null::integer
    from public.prompt_chain_runs r left join public.profiles p on p.user_id=r.created_by
    where bucket='caption-images' and r.input_media @> jsonb_build_array(jsonb_build_object('bucket',bucket,'path',object_name))
    union all
    select 'chain_step',r.id,coalesce(nullif(btrim(p.username),''),'Unknown creator'),r.created_at,
      'Prompt Studio output',case when public.prompt_studio_is_superadmin() then left(s.text,10000) else 'Superadmin access required to view this response.' end,
      null,null,null,case when public.prompt_studio_is_superadmin() then char_length(s.text)>10000 else false end,s.position
    from public.prompt_chain_run_steps s join public.prompt_chain_runs r on r.id=s.run_id left join public.profiles p on p.user_id=r.created_by
    where bucket='caption-images' and s.media @> jsonb_build_array(jsonb_build_object('bucket',bucket,'path',object_name))
  )
  select jsonb_build_object('imageId', p_image_id, 'total', (select count(*) from records),
    'offset', p_offset, 'limit', 20, 'records', coalesce((
      select jsonb_agg(jsonb_build_object('kind', kind, 'id', id, 'creator', creator, 'createdAt', created_at,
        'status', status, 'content', content, 'style', style, 'captions', captions,
        'publishedId', published_id, 'truncated', truncated, 'position', position) order by created_at desc nulls last, kind, id, position)
      from (select * from records order by created_at desc nulls last, kind, id, position limit 20 offset p_offset) page
    ), '[]'::jsonb)) into result;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION private.admin_relink_saved_image(p_target_id uuid, p_source_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare target storage.objects%rowtype; source storage.objects%rowtype; source_url text;
  caption_count integer := 0; draft_count integer := 0; profile_count integer := 0; post_count integer := 0; run_count integer := 0; step_count integer := 0;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Admin access required' using errcode = '42501'; end if;
  perform id from storage.objects where id in (p_target_id,p_source_id) order by id for share;
  select * into target from storage.objects where id=p_target_id;
  if not found then raise exception 'Image not found' using errcode='P0002'; end if;
  select * into source from storage.objects where id=p_source_id;
  if not found then raise exception 'Image not found' using errcode='P0002'; end if;
  if target.bucket_id not in ('caption-images','profile-photos','profile pictures') or target.bucket_id<>source.bucket_id
    or coalesce(source.metadata->>'mimetype','') not in ('image/jpeg','image/png','image/webp')
    or coalesce((source.metadata->>'size')::bigint,0) not between 1 and 3145728
    or source.archived_at is not null or coalesce(source.is_delete_marker,false) then
    raise exception 'Choose an available image from the same bucket' using errcode='22023';
  end if;
  if p_target_id=p_source_id then return jsonb_build_object('relinked',true,'updated',0); end if;
  source_url := '/api/saved-images/' || source.id::text || '/file';
  -- Grants retain legitimate private-profile access without trusting a user-
  -- editable profile URL to grant access to an arbitrary private asset.
  insert into private.saved_image_grants(image_id,user_id)
    select source.id,p.user_id from public.profiles p
      where private.image_reference_matches(p.profile_image,target.bucket_id,target.name,target.id)
        and private.saved_image_visible_to(target.id,p.user_id)
    union select source.id,p.user_id from public.posts p
      where p.user_id is not null and private.image_reference_matches(p.image_src,target.bucket_id,target.name,target.id)
        and private.saved_image_visible_to(target.id,p.user_id)
    on conflict do nothing;
  if target.bucket_id='caption-images' then
    update public.ai_generations set image_path=source.name where image_path=target.name;
    get diagnostics caption_count=row_count;
    update public.caption_drafts set image_path=source.name where image_path=target.name;
    get diagnostics draft_count=row_count;
    update public.prompt_chain_runs r set input_media=(
      select jsonb_agg(case when m.value->>'bucket'='caption-images' and m.value->>'path'=target.name
        then m.value||jsonb_build_object('path',source.name,'mime_type',source.metadata->>'mimetype') else m.value end order by m.position)
      from jsonb_array_elements(r.input_media) with ordinality as m(value,position))
    where r.input_media @> jsonb_build_array(jsonb_build_object('bucket','caption-images','path',target.name));
    get diagnostics run_count=row_count;
    update public.prompt_chain_run_steps s set media=(
      select jsonb_agg(case when m.value->>'bucket'='caption-images' and m.value->>'path'=target.name
        then m.value||jsonb_build_object('path',source.name,'mime_type',source.metadata->>'mimetype') else m.value end order by m.position)
      from jsonb_array_elements(s.media) with ordinality as m(value,position))
    where s.media @> jsonb_build_array(jsonb_build_object('bucket','caption-images','path',target.name));
    get diagnostics step_count=row_count;

  end if;
  update public.profiles set profile_image=source_url,updated_at=now()
    where private.image_reference_matches(profile_image,target.bucket_id,target.name,target.id);
  get diagnostics profile_count=row_count;
  update public.posts set image_src=source_url where private.image_reference_matches(image_src,target.bucket_id,target.name,target.id);
  get diagnostics post_count=row_count;
  return jsonb_build_object('relinked',true,'updated',caption_count+draft_count+profile_count+post_count+run_count+step_count,
    'captions',caption_count,'drafts',draft_count,'profiles',profile_count,'posts',post_count,'chainRuns',run_count,'chainSteps',step_count);
end;
$function$;

commit;

-- Shared image paths, idempotent caption saves, and Studio caption history.
-- Existing duplicate rows are retained; one existing row reserves each identity.
begin;

create function private.caption_result_key(p_user uuid,p_image text,p_style text,p_captions text[])
returns text language sql immutable strict set search_path='' as $$
  select encode(sha256(convert_to(jsonb_build_array(p_user::text,p_image,p_style,
    (select jsonb_agg(lower(btrim(caption)) order by position)
     from unnest(p_captions) with ordinality as options(caption,position)))::text,'UTF8')),'hex');
$$;
revoke all on function private.caption_result_key(uuid,text,text,text[]) from public,anon;
grant execute on function private.caption_result_key(uuid,text,text,text[]) to authenticated;

alter table public.caption_drafts add column content_key text;
alter table public.ai_generations add column content_key text;
with ranked as (
  select id,private.caption_result_key(user_id,image_path,style,captions) as key,
    row_number() over(partition by private.caption_result_key(user_id,image_path,style,captions) order by created_at,id) as position
  from public.caption_drafts
)
update public.caption_drafts d set content_key=r.key from ranked r where d.id=r.id and r.position=1;
with ranked as (
  select id,private.caption_result_key(user_id,image_path,style,array[caption]) as key,
    row_number() over(partition by private.caption_result_key(user_id,image_path,style,array[caption]) order by created_at,id) as position
  from public.ai_generations where image_path is not null
)
update public.ai_generations g set content_key=r.key from ranked r where g.id=r.id and r.position=1;
create unique index caption_drafts_content_key_unique on public.caption_drafts(content_key) where content_key is not null;
create unique index ai_generations_content_key_unique on public.ai_generations(content_key) where content_key is not null;

create function private.caption_draft_content_key() returns trigger
language plpgsql set search_path='' as $$
begin
  new.content_key:=private.caption_result_key(new.user_id,new.image_path,new.style,new.captions);
  -- Admin image replacement may coalesce old media references. Retain those
  -- existing records without making the replacement transaction fail.
  if tg_op='UPDATE' and new.user_id=old.user_id and new.style=old.style and new.captions=old.captions
    and exists(select 1 from public.caption_drafts where content_key=new.content_key and id<>new.id) then
    new.content_key:=null;
  end if;
  return new;
end; $$;
create function private.caption_generation_content_key() returns trigger
language plpgsql set search_path='' as $$
begin
  new.content_key:=private.caption_result_key(new.user_id,new.image_path,new.style,array[new.caption]);
  if tg_op='UPDATE' and new.user_id=old.user_id and new.style=old.style and new.caption=old.caption
    and exists(select 1 from public.ai_generations where content_key=new.content_key and id<>new.id) then
    new.content_key:=null;
  end if;
  return new;
end; $$;
revoke all on function private.caption_draft_content_key(),private.caption_generation_content_key() from public,anon,authenticated;
create trigger caption_drafts_set_content_key before insert or update of user_id,image_path,style,captions
on public.caption_drafts for each row execute function private.caption_draft_content_key();
create trigger ai_generations_set_content_key before insert or update of user_id,image_path,style,caption
on public.ai_generations for each row execute function private.caption_generation_content_key();

create function public.save_caption_draft(p_image_path text,p_prompt text,p_model text,p_style text,p_captions text[])
returns uuid language plpgsql security invoker set search_path='' as $$
declare caller uuid:=auth.uid(); fingerprint text; saved uuid;
begin
  if caller is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_image_path is null or char_length(p_image_path) not between 1 and 200
    or not private.can_use_caption_image(p_image_path)
    or p_prompt is null or char_length(p_prompt) not between 1 and 3000
    or p_model is null or char_length(btrim(p_model)) not between 1 and 100
    or p_style is null or p_style not in ('dry','wholesome','absurd','mixed')
    or not coalesce(public.valid_caption_draft_options(p_captions),false)
    or (p_style='mixed' and cardinality(p_captions)<>9)
    or (p_style<>'mixed' and cardinality(p_captions)<>3)
  then raise exception 'Invalid caption draft' using errcode='22023'; end if;
  fingerprint:=private.caption_result_key(caller,p_image_path,p_style,p_captions);
  perform pg_advisory_xact_lock(hashtextextended('caption-draft:'||fingerprint,0));
  select id into saved from public.caption_drafts where user_id=caller and content_key=fingerprint;
  if saved is not null then return saved; end if;
  insert into public.caption_drafts(user_id,image_path,prompt,model,style,captions)
  values(caller,p_image_path,p_prompt,btrim(p_model),p_style,p_captions)
  on conflict(content_key) where content_key is not null do nothing returning id into saved;
  if saved is null then select id into saved from public.caption_drafts where user_id=caller and content_key=fingerprint; end if;
  return saved;
end; $$;
revoke all on function public.save_caption_draft(text,text,text,text,text[]) from public,anon;
grant execute on function public.save_caption_draft(text,text,text,text,text[]) to authenticated;

create policy caption_drafts_prompt_studio_read on public.caption_drafts for select to authenticated
using ((select public.prompt_studio_is_superadmin()));
create policy caption_responses_prompt_studio_read on public.ai_caption_chain_runs for select to authenticated
using ((select public.prompt_studio_is_superadmin()));
create policy caption_images_prompt_studio_read on storage.objects for select to authenticated
using (bucket_id='caption-images' and (select public.prompt_studio_is_superadmin()));

alter table public.ai_caption_chain_runs drop constraint ai_caption_chain_runs_surface_check;
alter table public.ai_caption_chain_runs add constraint ai_caption_chain_runs_surface_check
check(surface in ('admin_panel','humor_project','prompt_studio'));

create index caption_drafts_library_created_idx on public.caption_drafts(created_at desc,id desc);
create index prompt_chain_input_media_refs_idx on public.prompt_chain_runs using gin(input_media);
create index prompt_chain_output_media_refs_idx on public.prompt_chain_run_steps using gin(media);

-- Existing functions are updated below without changing their signatures.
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

  fingerprint := private.caption_result_key(p_user_id,p_image_path,p_style,array[btrim(p_caption)]);
  perform pg_advisory_xact_lock(hashtextextended('caption-published:'||fingerprint,0));
  select id into saved_id from public.ai_generations where user_id=p_user_id and content_key=fingerprint;
  if saved_id is not null then return saved_id; end if;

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

  return saved_id;
end;
$function$;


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
 select * into draft from public.caption_drafts
 where id = draft_id and user_id = caller for update;
 if not found then
   raise exception 'Draft unavailable' using errcode = '42501';
 end if;
 if choice_index >= cardinality(draft.captions) then
   raise exception 'Invalid caption selection' using errcode = '22023';
 end if;
 if draft.published_generation_id is not null then return draft.published_generation_id; end if;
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
 update public.caption_drafts
 set published_generation_id = published, selected_index = choice_index
 where id = draft.id;
 return published;
end
$function$;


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
  if p_surface = 'prompt_studio' and not public.prompt_studio_is_superadmin() then
    raise exception 'Superadmin access required' using errcode = '42501';
  end if;
  if p_surface = 'admin_panel' and not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_surface is null or p_surface not in ('humor_project','admin_panel','prompt_studio')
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


CREATE OR REPLACE FUNCTION private.image_reference_total(p_bucket text, p_name text, p_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select (select count(*) from public.ai_generations where p_bucket = 'caption-images' and image_path = p_name)
    + (select count(*) from public.caption_drafts where p_bucket = 'caption-images' and image_path = p_name)
    + (select count(*) from public.prompt_chain_runs where p_bucket='caption-images'
       and input_media @> jsonb_build_array(jsonb_build_object('bucket',p_bucket,'path',p_name)))
    + (select count(*) from public.prompt_chain_run_steps where p_bucket='caption-images'
       and media @> jsonb_build_array(jsonb_build_object('bucket',p_bucket,'path',p_name)))
    + (select count(*) from public.profiles where private.image_reference_matches(profile_image, p_bucket, p_name, p_id))
    + (select count(*) from public.posts where private.image_reference_matches(image_src, p_bucket, p_name, p_id));
$function$;


commit;

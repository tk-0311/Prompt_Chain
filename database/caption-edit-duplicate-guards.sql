-- Block caption edits that would duplicate another result; preserve image relinking.
begin;
create or replace function private.caption_draft_content_key() returns trigger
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
create or replace function private.caption_generation_content_key() returns trigger
language plpgsql set search_path='' as $$
begin
  new.content_key:=private.caption_result_key(new.user_id,new.image_path,new.style,array[new.caption]);
  if tg_op='UPDATE' and new.user_id=old.user_id and new.style=old.style and new.caption=old.caption
    and exists(select 1 from public.ai_generations where content_key=new.content_key and id<>new.id) then
    new.content_key:=null;
  end if;
  return new;
end; $$;
commit;

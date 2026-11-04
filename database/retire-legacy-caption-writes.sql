-- Apply after both caller applications use the canonical Prompt Studio API.
-- Preserve legacy configurations for inspection; stop writes to the old source.
begin;
revoke execute on function public.admin_save_caption_prompt_chain(text,text,jsonb) from public,anon,authenticated;
alter table public.ai_caption_prompt_chain_steps drop constraint if exists ai_caption_prompt_chain_steps_model_id_fkey;
commit;

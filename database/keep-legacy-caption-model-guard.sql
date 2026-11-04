-- The application rollout is deferred. Keep production's legacy deletion guard
-- until both callers use the centralized service. No data or privileges change.
begin;
alter table public.ai_caption_prompt_chain_steps
  add constraint ai_caption_prompt_chain_steps_model_id_fkey
  foreign key (model_id) references public.ai_models(id) on delete restrict;
commit;

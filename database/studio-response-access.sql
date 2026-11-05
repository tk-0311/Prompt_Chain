-- Preserve legacy app history access; Studio responses require the flag.
begin;
alter policy ai_caption_chain_runs_admin_read on public.ai_caption_chain_runs
using ((select public.is_admin()) and surface<>'prompt_studio');
commit;

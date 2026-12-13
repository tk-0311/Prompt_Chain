# Applied News and Events prompt-change inputs

These files retain historical inputs for two explicitly authorized prompt-only saves on **2026-12-12** in production Supabase project **`apbmaxmpvkaltywewlsh`**. Their optimistic base revisions have already been consumed; **do not resubmit them**. Current verified snapshots are [News revision 4](../news-meme-concepts.json) and [Events revision 3](../events-meme-concepts.json).

| Applied input | Optimistic base revision | Verified saved revision |
| --- | --- | --- |
| [News: captions and metadata](news-meme-concepts-caption-options.proposed.json) | 2 | 3 |
| [Events: captions and metadata](events-meme-concepts-caption-options.proposed.json) | 1 | 2 |
| [News: preserve seed captions](news-meme-concepts.caption-choice-upgrade.proposed.json) | 3 | 4 |
| [Events: preserve seed captions](events-meme-concepts.caption-choice-upgrade.proposed.json) | 2 | 3 |

Each atomic save changed only step 2 and step 3 prompt text in both chains and advanced their canonical revisions/update timestamps. Full canonical chain/step guards were compared before writing, preserving all chain/step IDs, names/descriptions/titles, extraction prompts, models, enabled/image/output flags and editor permissions. Independent read-only verification matched all six saved prompt hashes, positions, models and flags to the corresponding expected snapshots after each save. Earlier revisions are archived under [history](../history/). No schema migration, model request, source-draft update, keyword assignment or publication was part of either data-only prompt save.

The latest approved change reference is `news-events-seed-caption-prompts-2026-12-12`. Verified current prompt lengths, in step order, are News **1,569 / 7,617 / 9,058** and Events **2,696 / 8,204 / 9,678**. Read-only verification and the current snapshots agree on all six prompt hashes. Both canonical chains remain editable through Studio.

## Source-concepts service contract

The signed `/api/v1/source-concepts` API accepts optional `caption_options_per_image:1|3`, defaulting to one for existing callers. It passes the count inside `caption_layout`, separately from `required_lines:1`. Without `caption_metadata`, three-choice mode retains `caption_options:[string,string,string]` and one-choice mode retains `lines`. Alternatives are separate choices for one below-image caption field. A manual generic Studio run with no count in its starting JSON defaults these saved prompts to three choices.

With `caption_metadata:true`, Studio reads the active shared keyword catalog through guarded `admin_list_meme_keywords` under the verified caller JWT before model/credential loading or paid execution. The signed caller cannot supply a catalog, prompt text or model. Only active `{id,name,description}` values enter the saved chain as `keyword_catalog`; an empty catalog is valid. Catalog failures, malformed fields and oversized input fail before AI. The complete source/template/catalog input remains capped at 32,000 characters.

Metadata image options contain `caption_options` objects shaped `{caption,style,keyword_ids}`. Each caption has one supported `dry`, `wholesome` or `absurd` style and zero to four distinct active catalog UUIDs. Styles need not rotate across alternatives. Unknown/inactive IDs, invented styles and normalized duplicate captions fail validation. Newly generated captions stay on one line, within seven words and 280 Unicode characters; classifications and keywords belong to the specific image-caption pair.

For exact existing-caption classification, send `existing_captions:[{template_id,caption}]` with `caption_metadata:true`. Studio passes `task:"classify_existing_captions"` to the saved chain and rejects changed wording, missing/added captions or changed image sets/order. Up to nine captions across three images, at most three per image, are accepted. Existing human captions may exceed seven words but remain one line and within 280 characters. Admin maps grouped output back to its saved flat indices and retains image versions and reasons.

The locally implemented seed expansion branch instead accepts `seed_captions:[{template_id,caption}]` only with `caption_options_per_image:3` and `caption_metadata:true`, mutually exclusive with `existing_captions`. Seeds must cover exactly the supplied 1–3 images, with at least one group below three captions and no more than nine distinct seed captions total. Studio passes `task:"expand_caption_choices"`; the saved prompts copy each seed verbatim first within its image group and add only missing alternatives to reach exactly three per image, assigning current metadata to every caption. Human seed text keeps the existing-caption bound; only appended captions have the seven-word limit. Output validation rejects seed substitutions, extra/missing images or wrong counts. Admin retains all original options at their flat indices and appends missing alternatives, preserving images, paths, versions, reasons and selected choices.

For a manual generic Studio run, provide source facts, described templates, `caption_layout`, `caption_metadata:true` and a valid `keyword_catalog` (or `[]`), plus the relevant task and fixed-caption field. This differs from the signed service, which owns keyword catalog loading.

## Installed support and unapplied upgrade

The separately authorized Admin setup migrations `20261213015814_source_concept_multiple_publications` and `20261213015819_source_concept_caption_options` are installed and verified. Their capability enables compatible new requests to ask for three choices and per-caption metadata. It does not expand old drafts. Classification alone preserves exact saved wording/images, and ordinary regeneration retains its original retry limit.

The additional [migration `20261213021052_source_caption_choice_upgrades`](../../../HumorProject_personal/supabase/migrations/20261213021052_source_caption_choice_upgrades.sql) and [upgrade contract](../../../HP_admin_panel/docs/source-caption-choice-upgrades.md) are **prepared and unapplied**. Prompt-update authorization does not authorize this new schema scope. The proposal adds a private bounded upgrade state, narrow Admin claim/finish/fail/state RPCs and a capability flag for explicit **Add caption choices**, with a separate three-attempt budget. No upgrade claim, automatic draft expansion or new background schedule has been enabled.

Read-only inspection of the latest manual generation attempt confirmed successful first/second steps and a failed Gemini final step, with older saved captions preserved. The local provider response-format correction and seed branch have mocked verification; no successful live Gemini response or persisted upgrade is claimed. Configuration persistence, installed database support, local mock behavior and actual provider success are distinct verification states.

# Prompt Studio chain snapshots

## Separate News and Events chains — saved and verified 2026-12-12

The user approved the original editable production chain save in shared project **`apbmaxmpvkaltywewlsh`**, then explicitly requested separate News and Events chains and completion. Both are now saved canonical configurations:

| Chain | Snapshot | Saved ID | Revision |
| --- | --- | --- | --- |
| **News — Meme Concepts** | [news-meme-concepts.json](news-meme-concepts.json) | `e7c06197-2937-435a-b8c5-b57b03d1ddab` | 4 |
| **Events — Meme Concepts** | [events-meme-concepts.json](events-meme-concepts.json) | `7292cedc-f307-41fe-a552-7fbd62d173c0` | 3 |

News updates the earlier combined chain and retains its three step IDs. Its links extract news tension and attribution, match real templates, and edit copy while verifying claims. It accepts `source.kind = article`.

Events is a separate three-link chain: find anticipation while protecting event details, match templates, then check timing and recommend the best concept. It accepts `source.kind = event`, requires explicit confirmed status and a timezone-qualified start timestamp, and validates an optional end timestamp. The calling application determines upcoming/date-window eligibility; the model does not infer it from its own clock. It does not invent hosts, prices, free food, registration, locations, attendance, or outcomes.

All six steps are enabled and text-only, with **Include original image: off**, using the existing registered **Gemini 3.1 Flash-Lite** model. The prompts, step titles, order, and models remain editable through Studio's existing canonical editor. Refresh **Prompt chains** to see both entries. No per-link temperature control is claimed or added.

### Initial split save and verification record

News revision 2 was saved through the authenticated Studio editor. Persistent native browser-control failures prevented the Events UI save, so the authorized Supabase connector created one Events chain and its three steps in one atomic data-only operation, using the same existing creator by database reference. No service-role key, Auth/RLS/grant change, or schema migration was used. At the initial save, Events could not be reopened in the UI. A later read-only Chrome check on 2026-12-12 opened the saved three-step Events chain, confirmed All changes saved · Revision 1 and editable Flash-Lite prompts/models, and left a refreshed list showing both separate chains. The earlier four-step browser draft was not the saved chain.

Independent read-only SQL on **2026-12-12** confirmed both names, IDs, revisions, positions 0/1/2, and exactly three enabled text steps per chain. At that initial split, all six prompt hashes matched the then-current snapshots (now archived as [News revision 2](history/news-meme-concepts.revision-2.json) and [Events revision 1](history/events-meme-concepts.revision-1.json)). Historical News prompt lengths were **1,569 / 1,909 / 2,116** characters; Events lengths are **2,696 / 2,863 / 3,090**, below the 12,000-character limit. Both use the same creator; the old combined-name count is zero. These two chains have zero assignments and zero generic runs. Local `parseChain` and mocked variable-interpolation checks also pass.

This was a configuration save only. No AI execution, Admin assignment/integration, renderer request, draft, publication, Storage mutation, or schema change was performed. The normal canonical rows can be edited in Studio; execution and the broader pipeline remain separate work.

### Caption choices, styles and keywords — prompt update verified 2026-12-12

The user explicitly authorized updating the saved production News/Events prompts. In the first atomic data-only operation, four step prompt texts were updated and News advanced **2 → 3**, Events **1 → 2**. Both chain IDs, all six step IDs, step titles/models/flags, extraction prompts and ordinary Studio editability remained intact. Read-only verification matched all six prompt hashes to those snapshots, now archived as [News revision 3](history/news-meme-concepts.revision-3.json) and [Events revision 2](history/events-meme-concepts.revision-2.json). Prompt lengths at that save were News **1,569 / 6,240 / 7,579** and Events **2,696 / 6,827 / 8,199**. The saved input files and contracts are described in [the applied change record](proposed/README.md).

Manual Studio starting JSON includes `source`, described `templates`, and `caption_layout:{mode:"below_image",required_lines:1,caption_options_per_image:3}`. Omitted caption counts default to three in the saved prompts. Explicit count one retains legacy `lines`; count three without metadata returns `caption_options` strings. For classification, use `caption_metadata:true` and `keyword_catalog:[{id,name,description}]` (or `[]`). Metadata options are `{caption,style,keyword_ids}`, with a style chosen from `dry`, `wholesome`, `absurd` and zero to four existing catalog IDs per caption. An optional `existing_captions:[{template_id,caption}]` requests exact-text/image classification without generating replacements. The signed Admin service loads the active catalog under its verified JWT; manual generic Studio input must supply it.

The first extraction step preserves source facts; the later steps match up to three saved images, keep three distinct alternatives per image when requested, and assign per-caption metadata only in metadata mode. New copy stays single-line/seven-word/280-character; human existing captions may exceed seven words but stay within 280 characters. Existing event timing/confirmation and news attribution safeguards remain.

This was a prompt-configuration save only: **no migration, AI execution, source draft, assignment or publication**. The user subsequently approved database activation. Both Admin setup migrations are applied and verified (`20261213015814_source_concept_multiple_publications`, `20261213015819_source_concept_caption_options`), and the signed-in Admin page reads the active three-caption/metadata capability. New compatible requests ask for three choices per image with style/keyword metadata. Existing drafts keep their old options until explicitly regenerated when retry rules permit; classification alone preserves their exact text/images. The ordinary Studio editor still allows changing these saved prompts and model choices.

### Preserve saved captions and add alternatives — prompt update verified 2026-12-12

The same explicit prompt-update permission covered four further step 2/3 text changes in production project **`apbmaxmpvkaltywewlsh`**. News advanced **3 → 4**, Events **2 → 3** under full canonical optimistic guards. IDs, titles, models, first extraction prompts, flags and edit permissions remain unchanged. Independent read-only verification matched all six saved prompt texts/hashes, positions, models and flags to the current JSON snapshots. Current prompt lengths are News **1,569 / 7,617 / 9,058** and Events **2,696 / 8,204 / 9,678**. Prior snapshots are archived in history. This data-only save created no schema, AI request, source-draft update, keyword assignment or publication.

The locally implemented signed source-concepts API accepts `seed_captions:[{template_id,caption}]` only with `caption_options_per_image:3` and `caption_metadata:true`, and rejects combining seeds with `existing_captions`. Its starting JSON contains `task:"expand_caption_choices"`. Supply 1–9 distinct seed captions spanning exactly the supplied 1–3 images, with at least one image below three choices. The saved chain preserves every seed verbatim in its image group, adds only missing alternatives to reach three per image, and assigns style/keyword metadata to all captions. Existing human seeds may exceed seven words but must remain one line and at most 280 characters; only newly added captions have the seven-word bound. The Admin caller restores the original flat prefix and appends new options so saved choices retain their indices.

The installed capability does not expand old drafts or reset their original generation budget. The separate [upgrade migration](../../HumorProject_personal/supabase/migrations/20261213021052_source_caption_choice_upgrades.sql) and [database/UI contract](../../HP_admin_panel/docs/source-caption-choice-upgrades.md) are **prepared and unapplied**, requiring explicit approval of that additional schema scope. Its proposed **Add caption choices** action uses an independent three-attempt upgrade budget and is capability-gated. No existing draft has been automatically upgraded.

Read-only inspection of the latest manual generation attempt confirmed successful steps 1 and 2 followed by Gemini final-step failure, preserving the older saved options. The local provider response-format correction and seed path are mock-tested; a successful live provider response, upgrade or publication has not been verified. Refresh Studio to load and edit the current News revision 4 / Events revision 3 configurations.

JSON files are verified snapshots, not deployment scripts or UI import files. Future edits must start from the current saved revision, rather than resubmitting archived review inputs.

## Historical combined chain — 2026-12-11

[news-events-meme-concepts.json](news-events-meme-concepts.json) preserves the original **News & Events — Meme Concepts** revision 1, created after explicit production approval from [article-generation.md](../../article-generation.md). Its three links were Extract tension and protect the facts; Match real templates and write lines; and Punch up, fact-check, and recommend.

Read-only verification at that save confirmed one chain with three enabled text-only Flash-Lite steps, matching prompt hashes and lengths **1,257 / 1,783 / 2,008**. It was reopened in Studio with editable fields and **All changes saved · Revision 1**. No model execution or assignment occurred. On 2026-12-12, that same chain ID became **News — Meme Concepts** revision 2; the historical JSON is not a third current chain and must not be used to overwrite the newer configuration.

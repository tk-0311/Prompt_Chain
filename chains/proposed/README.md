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

## Humor Project captions — applied 2026-12-13

The user approved saving the two step titles and prompt texts from the [review input](humor-project-captions.visual-grounding.proposed.json) to **Humor Project captions** in production Supabase project `apbmaxmpvkaltywewlsh`. Change `humor-project-captions-visual-grounding-2026-12-13` advanced the chain only assigned to `humor_project` from revision **1** to **2**. Revision **1** in the review input records the checked pre-save revision. Future edits start from the active Studio revision. [Verified revision 2](../humor-project-captions.json) · [Revision 1 history](../history/humor-project-captions.revision-1.json)

The first step records a factual photo brief that can be reused from the image-description cache. The second step writes and edits from either a fresh brief or saved description. It asks for a visible detail, a separate premise for each option, and a clear turn. It distinguishes dry understatement, playful wholesome humor, and grounded absurdity. A synthetic example is “Umbrella converted to satellite dish. Still no campus Wi-Fi.” for a photo of a flipped umbrella.

Read-only verification matched the saved titles **Observe the photo** and **Write and edit caption options** and prompt hashes `5a1514b261204b57e7323a20d0c36ef5` and `75e66036ee99c692ac0ff86a8a2c1d1a`. The check also confirmed both step IDs, Gemini vision and Groq text model bindings, step order, and image and text settings. Both chain parsers, all four mocked runner cases covering fresh and cached images in grouped and single-style modes, and all 34 targeted Studio tests passed. Personal receives three choices per style. Generated caption quality still needs a live sample review. [Production verification record](../../datastructure.md#humor-project-captions-revision-2)

## Compatibility-first proposal

[The pending prompt input](news-events.compatibility-first.proposed.json) targets the matching and final-review steps of News revision 4 and Events revision 3. The proposed prompts ask for at most three strong image matches, with a visible detail connected to a supported story detail for each match. They allow the final reviewer to drop weak choices and use a lower recent-use count only among similarly strong matches. Exact existing-caption classification and seed expansion retain their fixed-image rules.

When the Admin caller opts in with `image_selection: "compatibility_first"`, Studio validates a structured shortlist before the final step and restricts accepted final images to those IDs. Supported fresh requests may supply a nonnegative per-template `recent_use_count`. A structured no-match result ends the run with HTTP 422 and a safe explanation rather than saving a new draft. Deploy Studio before Admin for the opt-in wire contract. The proposed seven-day reader is tracked in the [draft workflow notes](../../../HP_admin_panel/docs/source-concept-drafts.md#compatibility-first-image-selection).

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

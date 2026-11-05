# Prompt Studio

A standalone Next.js application for The Humor Project. Build sequential prompt chains, edit and reorder steps, choose shared Supabase AI models for each step, and inspect the input, saved prompts, and output of every run.

## Features

- Google sign-in through Supabase Auth.
- Server authorization checks `profiles.is_superadmin === true` on every protected request. Database row policies and private storage enforce the same rule.
- Chain and step create, edit, and delete; drag handles and move buttons for reordering. Save commits the chain and all its steps in one transaction.
- Revision checks prevent silently overwriting another editor's changes.
- Each run saves an immutable chain revision. Steps execute individually so long chains work within Vercel request limits. Execution leases prevent simultaneous requests from running the same step twice. Interrupted runs can be resumed; failed steps can be retried without rerunning completed steps.
- Text and caption generation with the current catalog; private source uploads and signed media URLs. Image output is available only for models with verified image-generation support.
- Central AI execution for HP Admin Panel and HumorProject Personal, using the same chain and step records as the Studio editor. See [the shared chain/API contract](docs/centralized-prompt-chains.md).
- A dedicated **Generate media** workspace lets you select any saved chain, supply text or a source image, generate the result, inspect every step and retry failures. The editor shares the same input form and resumable run API.
- Chain-specific history and a paginated **Media & responses** library. Every native step shows its response, prompt template and submitted prompt. A separate **Application responses** tab displays saved HP Admin Panel and HumorProject Personal responses. Older app records do not contain prompt or chain snapshots and are labelled accordingly. Deleting a chain retains its native run history.
- Light, dark, and system themes, persisted in the browser.

## Local development

Use Node.js 24 or a compatible current Vercel Node.js runtime.

```sh
npm ci
# Create .env.local with the environment values below
npm run dev
```

Open http://localhost:4400. Configure the environment values below. There is no client-side auth bypass or demo account.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project API URL; `SUPABASE_URL` is also accepted |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser-safe publishable key; `SUPABASE_PUBLISHABLE_KEY` is also accepted; never use a service-role key |
| `GEMINI_API_KEY` | Server-only Gemini API key |
| `GEMINI_MODEL` | Preferred catalog model, e.g. `gemini-3.6-flash`; falls back to a configured model |
| `AI_MODEL_ENCRYPTION_KEY` | Same server-only 64-character hex secret as HP Admin Panel; opens saved model API keys |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `XAI_API_KEY` | Optional server provider keys when that registered model has no saved key |
| `APP_URL` | Optional canonical app origin, e.g. `https://your-app.vercel.app`; omit to use the current request origin |

The editor loads `ai_models` from the existing Supabase database. Manage models and saved API keys in HP Admin Panel, then use **Refresh models** in the chain editor. Each step selects its own registered model. Saved encrypted credentials take precedence over provider environment keys, using the same AES-256-GCM format and identity binding as HP Admin Panel. Credentials never enter browser responses or run snapshots.

Capabilities checked against official provider documentation on November 4, 2026:

| Registered model | Input | Output |
| --- | --- | --- |
| [Gemini 3.1 Flash Lite](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite) | Image + text | Text |
| [Gemini 3.6 Flash](https://aistudio.google.com/docs/models/gemini-3.6-flash) | Image + text | Text |
| [Groq GPT-OSS 20B](https://console.groq.com/docs/model/openai/gpt-oss-20b) | Text only | Text |

The capability registry in `lib/models.ts` matches exact provider, model ID, and endpoint identities. Newly registered models appear automatically and can receive text requests through the Gemini, OpenAI Responses, Anthropic Messages, Grok, or OpenAI-compatible adapters. Unknown image capabilities display **Image support unverified** and stay blocked until provider specifications are added to the registry. Image understanding does not imply image generation. None of the three current models generates images, so their image-output option is disabled. Model access, quota, and billing remain provider-dependent.

An image-capable Gemini step can describe the source image, then Groq can turn that text into jokes and captions. Turn off **Include the original source image** for text-only steps. The server validates the full chain and credentials before creating a run and checks the selected model again before every provider call. Runs retain provider/model/endpoint identities and stop if an identity changes rather than switching providers mid-run.

## Database setup

The schema has been applied to the configured Supabase project. For another existing Humor Project database, apply [`database/prompt-studio.sql`](database/prompt-studio.sql) once. It expects `profiles.user_id`, `profiles.role`, Supabase Auth, and Storage. Then apply [`database/shared-model-catalog.sql`](database/shared-model-catalog.sql), which links steps to the shared `ai_models` table and expands model IDs beyond Gemini. It preserves the legacy role helper, shared catalog policies, and both existing applications’ defaults. Deleting a catalog model leaves the chain step editable with its reference cleared; historical run snapshots remain intact. The base schema adds `is_superadmin`, migrates existing `role = 'admin'` accounts to true, creates the four Prompt Studio tables, transactional RPCs, row policies, and the private `prompt-chain-media` bucket. The legacy role column remains available for the other existing applications. The subsequent [`database/centralized-caption-chains.sql`](database/centralized-caption-chains.sql) migration unifies their configured caption chains with these same tables; [`test/centralized-database.sql`](test/centralized-database.sql) verifies migration preservation and authorization in a rolled-back transaction.

Only a trusted database administrator may grant or revoke the new flag. Authenticated users have no INSERT or UPDATE privilege on it. The application uses the user's session and publishable key throughout; no service-role key is required.

Allow these exact OAuth redirects in **Supabase → Authentication → URL Configuration**:

- `http://localhost:4400/auth/callback`
- `https://YOUR_PRODUCTION_DOMAIN/auth/callback`

Add a preview deployment's exact callback URL if you intend to sign in there. Enable Google as an Auth provider. The existing project's Google OAuth callback on Google's side remains the Supabase callback URL.

## Deploy to Vercel

Import `tk-0311/Prompt_Chain` and use the repository root (`.`). The committed `vercel.json` selects Next.js, installs from the lockfile with `npm ci`, and builds with `npm run build`.

To connect the existing Supabase project:

1. Open [Vercel → prompt-chain → Settings → Environment Variables](https://vercel.com/columbia-under/prompt-chain/settings/environment-variables).
2. Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` using the matching values in local `.env.local`. Select **Production** and any **Preview** environments you use. The equivalent server-only names `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are also accepted, with server-only values taking precedence.
3. Add the same server-only `AI_MODEL_ENCRYPTION_KEY` used by HP Admin Panel to read saved model keys. Add `GEMINI_API_KEY` (and optional `GEMINI_MODEL`) for registered Gemini models without a saved key. Configure any other provider environment keys only if needed.
4. Save the variables and redeploy the `main` branch. Environment changes apply to a new deployment; the local ignored `.env.local` file is not uploaded by Git.
5. In Supabase → Authentication → URL Configuration, allow `https://prompt-chain-chi.vercel.app/auth/callback` for Google sign-in.

Production builds validate the Supabase URL and publishable key before compilation. Missing settings now fail with the exact variable names and setup instructions, instead of deploying successfully and returning HTTP 500 on the homepage. The check also reads local `.env*` files through Next.js's normal environment loading. No separate Vercel–Supabase integration or database password is required for this application's Data API and Auth clients.

Secrets stay in `.env.local` or Vercel environment variables and must not be committed. `AI_MODEL_ENCRYPTION_KEY` must match HP Admin Panel in every Vercel environment that uses the shared saved credentials.

## Choose the chain used by each app

On the **Prompt chains** page, use **App connections** to select a saved chain for **HP Admin Panel** or **HumorProject Personal**, then click **Apply chain** for that app. Both apps may share a chain. **Edit chain** opens the current assignment; **Refresh** reloads saved chains, model readiness and current choices.

Only superadmins can change assignments. Eligible chains need at least one active step, the source image on the first active step, text outputs, registered models, verified image-input support where needed, and configured credentials. Save editor changes before selecting a chain. Changing an assignment affects new caption requests; existing runs and their saved prompts remain intact. A stale assignment or edited candidate returns a conflict and requires review before applying again.

The [`database/app-chain-selection.sql`](database/app-chain-selection.sql) migration adds transactional selection and protects concurrent chain edits. [`test/app-chain-selection.sql`](test/app-chain-selection.sql) verifies selection, independent/shared app choices, exact timestamp/revision checks, caption requirements and access denial inside a rolled-back transaction.

## Generate media

Open **Generate media** in the sidebar, select a saved prompt chain and add any required source image or optional starting text. Click **Generate media** to run its enabled steps in order. The results panel shows progress, the final output, every step response, saved prompt details and retry controls. Outputs are also kept in **Media & responses**. A saved chain's editor has a **Generate media** shortcut.

The default **Humor Project caption media** mode uses the same caption runner as HumorProject Personal, saves nine options in `caption_drafts` with `style = mixed`, and publishes a selected option through `publish_caption_choice` into `ai_generations`. The **General chain test** mode preserves arbitrary output instructions and its run trace. HP Admin Panel and HumorProject Personal continue using the centralized caption API, which adds their humor styles and required structured caption format. A general Studio run is not an exact preview of those additional caption rules. Provider credentials remain server-side, and superadmin authorization is enforced by the existing run endpoints.

## Prompt inputs and outputs

Each prompt automatically receives the original starting text and the previous step's text output. You can place `{{input}}`, `{{previous}}`, or `{{step:1}}` (an earlier step number) inside a prompt. Step-number references follow the active step ordering and are validated when saving. Disabled steps remain editable and are skipped during execution.

Starting text is optional: a saved prompt can contain the complete task. An enabled step with **Include the original source image** requires a source upload; an uploaded image must be used by at least one enabled step. The setting attaches the uploaded source to that step. Generated images from the immediately previous step are passed forward automatically. Upload PNG, JPEG, or WebP files under 3 MB. Generated files are limited to 3 MB each and stay private. Signed links expire after an hour; refresh the run or history to renew them. A missing or unavailable image is labelled in history while the saved prompts and text responses remain readable.

Runs continue step by step while the browser stays open. Closing the browser pauses before the next request; use **Resume run** in history. If a server request was interrupted, its lease expires after 90 seconds. An explicit retry can then repeat that step; a provider request interrupted after generation may incur a second charge on retry.

## Verification

```sh
npm test
npm run typecheck
npm run build
node --env-file=.env.local scripts/verify-provider.mjs
```

The provider verification performs a real model lookup and one small text-generation request. It prints no credentials.

[`test/database.sql`](test/database.sql) exercises CRUD, ordering, stale revisions, immutable run snapshots, duplicate leases and outputs, deletion with retained history, anonymous denial, regular-user denial, storage denial, and blocked self-promotion. It uses existing identities and rolls back every test record. Run it using a trusted database connection or the Supabase SQL editor.

## Shared media storage and duplicate prevention

All new Prompt Studio photo uploads and generated images use `caption-images` and the same byte-based SHA-256 upload helper as HP Admin Panel and HumorProject Personal. Identical uploads for the same owner reuse an existing object, including simultaneous uploads. The saved-image picker can reuse an authorized existing image without another upload. Separate private owners retain their existing access boundaries.

Apply `database/unified-caption-media.sql`, then `database/shared-image-references.sql`, `database/caption-chain-media-links.sql`, `database/studio-response-access.sql` and `database/caption-edit-duplicate-guards.sql` before deploying the updated callers. It adds database identities for caption results, an idempotent `save_caption_draft` RPC, and repeat-safe publishing through both existing publish functions. Different captions on one image remain separate media. Existing duplicate rows and older `prompt-chain-media` files are retained; older runs continue reading their original bucket. Shared image cleanup now counts Studio run references.

**Generated media** shows source photos, caption drafts, published captions, generic chain runs, and saved responses from all three platforms. Legacy app rows are not assigned to a chain unless an actual link was recorded. `test/unified-caption-media.sql` verifies the shared records and permissions inside a rolled-back transaction.


## Manage caption drafts

In **Media & responses → Photos & captions → Drafts**, use **Create draft**, **Edit draft**, or **Delete draft**. Manual creation accepts a source upload or a saved image and either nine grouped options or three options in one humor style. Editing supports caption text, description, model label, style, and changing the draft photo. Generated and manually created drafts share the same records and duplicate protection.

Apply `database/studio-draft-crud.sql` after the shared media migrations. Draft mutations require `profiles.is_superadmin = true`, including accounts without the legacy admin role. Revisions detect concurrent changes from Studio, HP Admin Panel, image replacement, and publication. Draft editing applies to unpublished options. Publishing consumes the draft; deleting an unpublished draft keeps shared images and any existing published posts. Deletion requires an explicit confirmation in the interface. New drafts retain the existing daily allowance. `test/studio-draft-crud.sql` exercises the real RPCs and rolls back all fixtures.


Draft cards also have **Publish draft**. Choose a caption, review the photo and selected text, then click **Publish selected caption**. This works with three-option and nine-option drafts, including drafts created in the other applications. Publication retains the original creator and saves into the shared `ai_generations` format. The published caption appears in the library and the consumed draft disappears automatically.

Apply `database/studio-draft-publishing.sql` after `database/studio-draft-crud.sql`. Its superadmin-only RPC rejects stale selections, keeps repeated publishing idempotent, and reuses an existing identical post. The other applications keep their existing owner-only publishing RPC. `test/studio-draft-publishing.sql` checks creator preservation, duplicate prevention and compatibility in a rolled-back transaction.


Publishing from Studio makes the caption available in **HumorProject Personal**, whose public feed reads the same `ai_generations` records. The publish dialog names this destination and offers a direct link to the published caption. During localhost testing, links open `http://localhost:3000/captions/<id>`. For hosted links, set `HUMOR_PROJECT_URL` to the Personal app's HTTPS origin in Prompt Studio. This setting changes only the destination link; publication always uses the shared database. Deploy the Personal app's `/captions/[id]` page alongside these links.


Publishing now consumes matching drafts across Studio, HP Admin Panel and HumorProject Personal. The selected caption stays in `ai_generations`; unselected draft options are deleted. Minimal private receipts preserve repeat-safe publishing and daily allowances without retaining option text. Chain-specific published history keeps its own link to the selected post. Apply `database/retire-published-drafts.sql` to retire existing published drafts too.

General chain runs support creation without execution, viewing all step responses, editing a run name and notes, editing starting input before execution, and confirmed deletion. AI responses and the input used for an executed run stay as recorded. Deletion removes the run and its responses while keeping shared storage images. Apply `database/general-run-crud.sql`. Active steps and stale revisions block edits/deletes.

# Prompt Studio

A standalone Next.js application for The Humor Project. Build sequential prompt chains, edit and reorder steps, generate text or images with Gemini, and inspect the input, saved prompts, and output of every run.

## Features

- Google or email/password sign-in through Supabase Auth.
- Server authorization checks `profiles.is_superadmin === true` on every protected request. Database row policies and private storage enforce the same rule.
- Chain and step create, edit, and delete; drag handles and move buttons for reordering. Save commits the chain and all its steps in one transaction.
- Revision checks prevent silently overwriting another editor's changes.
- Each run saves an immutable chain revision. Steps execute individually so long chains work within Vercel request limits. Execution leases prevent simultaneous requests from running the same step twice. Interrupted runs can be resumed; failed steps can be retried without rerunning completed steps.
- Text and image generation; private source uploads and generated images; signed media URLs.
- Chain-specific history and a paginated workspace media library. Deleting a chain retains its run history.
- Light, dark, and system themes, persisted in the browser.

## Local development

Use Node.js 24 or a compatible current Vercel Node.js runtime.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open http://localhost:4400. Configure the environment values below. There is no client-side auth bypass or demo account.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project API URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser-safe publishable key; never use a service-role key |
| `GEMINI_API_KEY` | Server-only Gemini API key |
| `GEMINI_MODEL` | Default text model, e.g. `gemini-3.6-flash` |
| `APP_URL` | Optional canonical app origin, e.g. `https://your-app.vercel.app`; omit to use the current request origin |

The editor fetches current Gemini model availability. Choose a model that supports image generation for **Image + text** steps; `gemini-3.1-flash-image` was available during verification. Model access, quota, and billing depend on your Gemini account.

## Database setup

The schema has been applied to the configured Supabase project. For another existing Humor Project database, apply [`database/prompt-studio.sql`](database/prompt-studio.sql) once. It expects `profiles.user_id`, `profiles.role`, Supabase Auth, and Storage. It adds `is_superadmin`, migrates existing `role = 'admin'` accounts to true, creates the four Prompt Studio tables, transactional RPCs, row policies, and the private `prompt-chain-media` bucket. The legacy role column remains available for the other existing applications.

Only a trusted database administrator may grant or revoke the new flag. Authenticated users have no INSERT or UPDATE privilege on it. The application uses the user's session and publishable key throughout; no service-role key is required.

Allow these exact OAuth redirects in **Supabase → Authentication → URL Configuration**:

- `http://localhost:4400/auth/callback`
- `https://YOUR_PRODUCTION_DOMAIN/auth/callback`

Add a preview deployment's exact callback URL if you intend to sign in there. Enable Google as an Auth provider. The existing project's Google OAuth callback on Google's side remains the Supabase callback URL.

## Deploy to Vercel

Import `HpFinalProject/Prompt_Chain`, select Next.js, and use the repository root. Add the environment values above for Production and any Preview environments you use. Deploy the `main` branch. Add the resulting production callback URL to Supabase's redirect allowlist.

Secrets stay in `.env.local` or Vercel environment variables and must not be committed. `AI_MODEL_ENCRYPTION_KEY` from the older admin application is unused here: this application uses its server-side Gemini key.

## Prompt inputs and outputs

Each prompt automatically receives the original starting text and the previous step's text output. You can place `{{input}}`, `{{previous}}`, or `{{step:1}}` (an earlier step number) inside a prompt. Step-number references follow the current ordering and are validated when saving.

The **Include the original source image** setting attaches the uploaded source to that step. Generated images from the immediately previous step are passed forward automatically. Upload PNG, JPEG, or WebP files under 3 MB. Generated files are limited to 10 MB each and stay private. Signed links expire after an hour; refresh the run or history to renew them.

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

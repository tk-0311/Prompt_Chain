# Operations telemetry coverage

Prepared application changes: **2026-12-12**, production target **apbmaxmpvkaltywewlsh**. This is a source contract, not proof of deployment. The v4 database setup is prepared separately and requires explicit production approval. No migration, backfill, live AI request or agent-created telemetry row was executed for this change.

The server records one metric for each covered API request after an existing identity check authenticates its Supabase client. `surface=prompt_studio` identifies the server handling the HTTP request. `activity=request` identifies ordinary API work; `activity=ai` identifies a logical AI operation that may execute zero, one or several provider calls. An Admin request and the separate Studio HTTP request it makes are separate requests on their respective surfaces. Neither number is a billable provider-call count.

| API boundary | Methods | Fixed metric route | Activity |
| --- | --- | --- | --- |
| `/api/assignments` | GET, POST | `studio.assignments` | `request` |
| `/api/chains/[id]` | DELETE | `studio.chain` | `request` |
| `/api/chains` | GET, POST | `studio.chains` | `request` |
| `/api/drafts/[id]` | GET, PUT, DELETE | `studio.draft` | `request` |
| `/api/drafts` | POST | `studio.drafts` | `request` |
| `/api/media/generate` | POST | `studio.media.generate` | `ai` |
| `/api/media/publish` | POST | `studio.media.publish` | `request` |
| `/api/media` | GET | `studio.media` | `request` |
| `/api/models` | GET | `studio.models` | `request` |
| `/api/responses/[id]` | GET | `studio.response` | `request` |
| `/api/responses/metrics` | GET | `studio.responses.metrics` | `request` |
| `/api/responses` | GET | `studio.responses` | `request` |
| `/api/runs/[id]/advance` | POST | `studio.runs.advance` | `ai` |
| `/api/runs/[id]` | GET, PUT, DELETE | `studio.run` | `request` |
| `/api/runs` | GET, POST | `studio.runs` | `request` |
| `/api/saved-images/[[...path]]` | GET | `studio.saved-images` | `request` |
| `/api/v1/captions` | POST | `studio.service.captions` | `ai` |
| `/api/v1/catalog` | POST | `studio.service.catalog` | `request` |
| `/api/v1/image-description` | POST | `studio.service.image-description` | `ai` |
| `/api/v1/meme-keywords` | POST | `studio.service.meme-keywords` | `ai` |
| `/api/v1/source-captions` | POST | `studio.service.source-captions` | `ai` |
| `/api/v1/source-concepts` | POST | `studio.service.source-concepts` | `ai` |
| `/api/v1/source-suggestions` | POST | `studio.service.source-suggestions` | `ai` |

The shared JSON response helper extracts only fixed model/failure metadata. A provider failure from advancing a run is an operation failure even when the endpoint returns the failed run with HTTP 200. Reading an already failed run is a successful read. Unexpected thrown errors record HTTP 500 before being rethrown. Concurrent requests keep their client and metadata separate. Final model attribution is the last known model of the operation, not a tally of all models used.

The writer tries `record_app_telemetry_v4` with surface/activity, actual elapsed request duration up to one hour, actual HTTP status, independent operation success and optional failure-only bounded chain diagnostics. It waits at most 1.5 seconds in total and never turns a telemetry error into a product failure. Returned RPC errors are checked; logging includes only a fixed warning and safe error code. Only a missing-function response permits one legacy-v3 fallback. That fallback clips duration to the existing 120-second contract and drops contexts incompatible with v3 (including Studio and more than five links). Without the v4 migration, new surface/activity metadata and full long-request timing are unavailable; historical rows remain unknown.

Source-chain failure diagnostics now measure elapsed time with the same injected clock as execution. The separate caption response-history RPC retains its established 120-second per-step compatibility bound; its schema is unchanged.

Excluded: anonymous/failed-authentication traffic, origin checks rejected before identity verification, static assets, rendered-page/network/browser timings, OAuth/login/logout routes (`/api/session`), direct browser-to-Supabase traffic, provider request/retry counts, token usage and billing/cost. No metric contains request/response bodies, captions, prompts, image data, user IDs, JWTs, credentials or provider error messages. Actual operation latency excludes the metric-write overhead.

Mocked tests verify long durations, missing-only fallback, safe diagnostic fields, timeouts, exact HTTP/business outcomes, unexpected exceptions, anonymous exclusion and concurrent request isolation. They do not invoke Supabase or live model providers.

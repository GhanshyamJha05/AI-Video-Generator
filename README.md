# ClipForge

AI text-to-video web application built with Next.js (App Router), strict TypeScript, Tailwind CSS, and Prisma (SQLite in dev, PostgreSQL-ready).

## Features (All 4 Milestones Implemented)

- **Auth & Sessions**: Email/password registration and login (`scrypt` + HMAC-SHA256 `HttpOnly` cookie), plus optional dev demo sign-in (`ENABLE_DEMO_AUTH=true`).
- **Append-Only Credit Ledger**: Derived user balances (`SUM(delta)`), atomic debit on job creation keyed by client `idempotencyKey` (concurrent double-submits cannot double-charge), single-refund guarantee on terminal failure (`@@unique([jobId, reason])`), and `GET /api/credits` ledger history.
- **Job State Machine**: Guarded transitions (`QUEUED -> RUNNING -> FINALIZING -> SUCCEEDED | FAILED`) with retry classification, capped exponential backoff, and stuck-job reaper (`reapStuckJobs()`).
- **Provider Abstraction**: `VideoProvider` interface (`submit`, `getStatus`, `getResult`, `cancel`) with both `MockVideoProvider` (`VIDEO_PROVIDER=mock`) and `FalVideoProvider` (`VIDEO_PROVIDER=fal`, targeting `FAL_MODEL_ENDPOINT_ID` from config).
- **Webhook Verification**: `POST /api/webhooks/fal` verifies Ed25519 signatures against `https://rest.fal.ai/.well-known/jwks.json` (±300s timestamp window) and reconciles via `provider.getStatus()` / `provider.getResult()` rather than trusting webhook bodies directly.
- **Moderation & Rate Limits**: Fail-closed OpenAI moderation (`omni-moderation-latest`) with configurable `MODERATION_THRESHOLD`, clear rejection reasons before touching credits or providers, per-user DB token bucket (`429` + `Retry-After`), hard caps on duration (`3s`/`5s`/`8s`) and resolution (`480p`/`720p`), and global daily spend ceiling with structured warning logs.
- **Prompt Enhancer & Studio UI**: `POST /api/prompts/enhance` expands short prompts into shot descriptions (subject, action, camera movement, lighting, style) while keeping the original editable; mobile-first UI supports `16:9`, `9:16`, `1:1`, `480p`/`720p`, `3s`/`5s`/`8s`, and a "My Videos" gallery with status, duration, cost, download links, and failure reasons.
- **Storage Abstraction**: `Storage` interface with `LocalDiskStorage` keyed by `jobId`, serving verified video files through `/api/jobs/[id]/video`.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Create your local environment file from the template:
   ```bash
   cp .env.example .env
   ```
   For Milestone 1 offline development, set `ENABLE_DEMO_AUTH="true"` and keep `VIDEO_PROVIDER="mock"`.

3. Run database migrations and generate Prisma Client:
   ```bash
   npx prisma migrate dev
   ```

4. Start the development server:
   ```bash
   npm run dev
   ```

5. Run checks and tests:
   ```bash
   npm run lint
   npx tsc --noEmit
   npm test
   npm run build
   ```

## Environment Variables

See [`.env.example`](.env.example) for the complete list. Required at boot (validated via Zod in `src/lib/env.ts`):

| Variable | Description |
|---|---|
| `DATABASE_URL` | Prisma connection string (`file:./dev.db` for SQLite or `postgresql://...` for Postgres). |
| `AUTH_SECRET` | Random secret (`>= 32` chars) used to sign `clipforge_session` cookies. |
| `INTERNAL_CRON_SECRET` | Bearer secret (`>= 16` chars) protecting `POST /api/internal/reap`. |
| `ENABLE_DEMO_AUTH` | `"true"` to enable one-click demo login in local dev; `"false"` in production. |
| `VIDEO_PROVIDER` | `"mock"` (Milestone 1) or `"fal"` (Milestone 2). Requires `FAL_KEY` when `"fal"`. |
| `FAL_MODEL_ENDPOINT_ID` | Hosted model endpoint ID (`fal-ai/bytedance/seedance/v1/pro/fast/text-to-video`). |
| `FAL_WEBHOOK_URL` | Optional HTTPS webhook URL passed to provider queue requests. |
| `FAL_USER_ID` | Optional fal.ai user ID for strict webhook header verification. |
| `MODERATION_PROVIDER` | `"mock"` or `"openai"` (requires `OPENAI_API_KEY` when `"openai"`). |
| `MODERATION_THRESHOLD` | Category score threshold (`0..1`, default `0.5`). |
| `ENHANCE_PROVIDER` | `"mock"` or `"openai"` (requires `OPENAI_API_KEY` when `"openai"`). |
| `STORAGE_DRIVER` | `"local"` (behind `Storage` interface). |
| `STORAGE_LOCAL_DIR` | Local directory for persisted video clips (`./storage/videos`). |
| `MAX_VIDEO_BYTES` | Maximum allowed download size in bytes (default `104857600`). |
| `PROVIDER_MAX_DURATION_MS` | Max `RUNNING` duration before `reapStuckJobs` fails & refunds (`300000`). |
| `PROVIDER_QUEUE_TIMEOUT_MS` | Max `QUEUED` wait time before reaping (`600000`). |
| `FINALIZE_TIMEOUT_MS` | Max `FINALIZING` download time before reaping (`120000`). |
| `JOB_MAX_ATTEMPTS` | Maximum provider submit attempts (`3`). |
| `INITIAL_USER_CREDITS` | Credits granted on registration (`100`). |
| `DAILY_SPEND_CEILING_CREDITS` | Global daily credit ceiling (`5000`). |
| `RATE_LIMIT_CAPACITY` | Per-user token bucket capacity (`5`). |
| `RATE_LIMIT_REFILL_PER_SEC` | Token refill rate per second (`0.05`). |

## Job Lifecycle

1. `POST /api/jobs` authenticates the user, checks moderation + daily ceiling + rate limit, and inside one DB transaction locks the user row, deduplicates `(userId, idempotencyKey)`, checks derived balance (`SUM(delta)`), creates the job in `QUEUED`, and appends a negative `JOB_DEBIT` entry to `credit_ledger`.
2. Outside the DB transaction, `provider.submit()` dispatches the job. Retryable errors (`429`, `5xx`, timeouts) schedule exponential backoff up to `JOB_MAX_ATTEMPTS`; terminal errors (`4xx` validation/moderation) transition immediately to `FAILED` with a single `JOB_REFUND`.
3. `GET /api/jobs/[id]` (and verified webhooks in M2) drives transitions via guarded updates (`UPDATE ... WHERE id = ? AND status = ?`):
   - `QUEUED -> RUNNING` when provider reports `IN_PROGRESS`.
   - `QUEUED | RUNNING -> FINALIZING` (single-winner lock) when provider reports `COMPLETED`.
   - `FINALIZING -> SUCCEEDED` after verifying `provider.getResult()`, validating `Content-Type` and `MAX_VIDEO_BYTES`, and persisting to `Storage`.
4. `reapStuckJobs()` (called via `POST /api/internal/reap` and opportunistic sweeps) fails and refunds jobs stuck in `QUEUED`, `RUNNING`, or `FINALIZING` past configured timeouts.

## Swapping Models or Providers

1. **Swap models** on the same provider: update `FAL_MODEL_ENDPOINT_ID` in `.env` (no code changes needed if input schema matches, or adapt parameter mapping in the provider file).
2. **Add a new provider**: implement `VideoProvider` (`src/lib/providers/types.ts`) in a new file under `src/lib/providers/`, validate responses with Zod, and wire the new `VIDEO_PROVIDER` key in `src/lib/providers/index.ts`.

## Switching to PostgreSQL

1. Update `provider = "postgresql"` in `prisma/schema.prisma`.
2. Set `DATABASE_URL="postgresql://user:pass@host:5432/clipforge"` in `.env`.
3. Regenerate migrations for Postgres (`npx prisma migrate deploy` or fresh `prisma migrate dev`) and run `npx prisma generate`. All queries use standard Prisma transactions and explicit `orderBy` without SQLite-specific SQL.

## Known Limitations

- Storage currently implements `LocalDiskStorage` for dev; an S3 or R2 adapter needs to be added behind `Storage` (`src/lib/storage/types.ts`) for multi-instance production deployments.
- Stuck-job reaping runs via `POST /api/internal/reap` (external cron/scheduler) plus opportunistic sweeps and a dev server interval (`src/instrumentation.ts`).
- Live `fal.ai` generation and OpenAI moderation/enhancement require `FAL_KEY` and `OPENAI_API_KEY` in `.env` (not committed).
- Prisma migrations in `prisma/migrations/` were generated for SQLite and must be regenerated when switching `provider = "postgresql"`.

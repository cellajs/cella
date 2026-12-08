# Backend Scripts

Development and build scripts for the backend.

## Root Scripts

- **generate.ts** - Runs `drizzle-kit generate` (schema diff), then collects raw-SQL side-effects (RLS, CDC, triggers) into one combined migration
- **generate-openapi.ts** - Writes the OpenAPI spec to `openapi.cache.json`
- **seeds.ts** - Runs migrations, then the seed scripts from config. `pnpm seed <name>` runs one; `pnpm seed showcase` writes the curated dataset of `seeds/showcase.app.json` that the marketing screenshots show, and runs only when named, on an empty throwaway database
- **upload-seed-assets.ts** (`pnpm seed:assets`) - Publishes `seeds/assets/` to the public bucket under an immutable version prefix and writes `seeds/seed-assets.json`, the manifest the attachment seed reads. Needs `S3_ACCESS_KEY_ID`; `--check` verifies the published set anonymously and needs nothing
- **set-bucket-cors.ts** (`pnpm s3:cors [origins]`) - Adds the frontend origin, or a comma-separated list, to browser CORS on the shared development buckets. It keeps the origins already allowed and prints the full list after the run
- **mint-session.ts** (`pnpm session:mint <email> [hours]`) - Mints a session for a local user and prints its signed cookie and a curl line, for driving the app without signing in. The user's sessions list names it `session:mint`, and each run deletes the ended mints of earlier runs. A user with a passkey or an authenticator app signs in with it, which counts as a fresh step-up: a system admin's writes go through until the step-up window closes, and a new mint opens it again. Development and test mode only; a hand-built cookie never authenticates, since every mode signs cookies
- **admin-factors-export.ts** (`pnpm admin-factors:export`) - Prints the seeded admin's passkeys and authenticator app as the `DEV_ADMIN_PASSKEYS` and `DEV_ADMIN_TOTP_SECRET` lines of `.env`, which the `factors` seed reads. Development mode only

## Folders

- **migrations/** - Migration generator scripts (CDC setup, activity triggers)
- **seeds/** - Seed data by entity: user, organizations, `data` for product entities. `agent` seeds `agent-test@cellajs.com`, the user agents sign in as, with the admin's memberships; `pnpm seed agent` adds it to a database seeded before it. `factors` gives both the factor their system role needs: the admin the passkeys and authenticator app of `.env`, the agent user an authenticator app whose secret nobody keeps
- **seeds/assets/** - Source files of the seeded attachments, one folder per file with `original` plus optional `thumbnail`, `preview` and `converted` variants; a changed set gets a new version prefix in `seeds/seed-assets.ts`
- **drizzle-studio/** (`pnpm studio`) - Start Drizzle Studio on this checkout's port; `pnpm dev` starts it too, and `pnpm stop` ends it. It runs SQL as `DATABASE_ADMIN_URL` for any website that calls its port

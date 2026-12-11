<!-- review status:unreviewed -->
# Backend Scripts

The backend's commands, and the database release code the migrate service runs. The root commands (`pnpm generate`, `pnpm seed`, `pnpm studio`, `pnpm docker`) call into this folder; the others run from the repo root as `pnpm --filter backend <script>`.

## Commands

- **generate.ts** (`pnpm generate`) - Runs `drizzle-kit generate` for the schema diff, then writes the side effects of `migrations/` into one combined migration. `pnpm generate --squash` replaces every migration folder with one baseline of the whole schema, whose first line names the newest folder it replaces
- **generate-openapi.ts** - Writes the OpenAPI spec to `openapi.cache.json` and skips when no file the spec reads changed; `pnpm sdk` runs it, `--force` regenerates
- **seeds.ts** (`pnpm seed`) - Runs the migrations, then every `seeds/*.seed.ts` in filename order. `pnpm seed <name>` runs one; `pnpm seed showcase` writes the curated dataset of `seeds/showcase.app.json` that the marketing screenshots show, and runs only when named, on an empty throwaway database
- **upload-seed-assets.ts** (`seed:assets`) - Publishes `seeds/assets/` to the public bucket under an immutable version prefix and writes `seeds/seed-assets.json`, the manifest the attachment seed reads. Needs `S3_ACCESS_KEY_ID`; `--check` verifies the published set anonymously and needs nothing
- **set-bucket-cors.ts** (`s3:cors [origins]`) - Adds the frontend origin, or a comma-separated list, to browser CORS on the shared development buckets. It keeps the origins already allowed and prints the full list after the run
- **mint-session.ts** (`session:mint <email> [hours]`) - Mints a session for a local user and prints its signed cookie and a curl line, for driving the app without signing in. The user's sessions list names it `session:mint`, and each run deletes the ended mints of earlier runs. A user with a passkey or an authenticator app signs in with it, which counts as a fresh step-up: a system admin's writes go through until the step-up window closes, and a new mint opens it again. Development and test mode only; a hand-built cookie never authenticates, since every mode signs cookies
- **admin-factors-export.ts** (`admin-factors:export`) - Prints the seeded admin's passkeys and authenticator app as the `DEV_ADMIN_PASSKEYS` and `DEV_ADMIN_TOTP_SECRET` lines of `.env`, which the `factors` seed reads. Development mode only
- **auth-export.ts** (`auth:export [--out <file>]`) - Writes every account with a proven address in the import shape of Hanko, decrypted secrets included
- **docker-compose.ts** (`compose`) - `docker compose` on `backend/compose.yaml` with this checkout's project name and database ports; `pnpm docker` and the test database commands go through it
- **stop-database.ts** (`docker:down`) - Stops the database container, unless this checkout runs on shifted dev ports and shares the main checkout's container
- **drizzle-studio/** (`pnpm studio`) - Starts Drizzle Studio on this checkout's port; `pnpm dev` starts it too, and `pnpm stop` ends it. It runs SQL as `DATABASE_ADMIN_URL` for any website that calls its port

## Release code

- **db/** - What the migrate service runs at every release, and `pnpm seed` before its seeds: `migrate-database.ts` checks the server version, makes the local logins (`create-db-roles.ts`), applies the migrations (a database that applied a squashed history records its baseline without running it, and one behind that history is refused), installs the job store (`install-jobs-schema.ts`), then grants the roles and checks the end state (`verify-database.ts`)
- **migrations/** - One producer per `*.migration.ts` of the raw SQL drizzle-kit cannot express (RLS, CDC publication, triggers, grants), in filename order. `combine-side-effects.ts` writes them into one folder; `baseline.ts` holds the line a squash's baseline opens with
- **start-tunnel.ts** - Opens the ngrok tunnel the API starts in tunnel mode

## Shared files

- **types.ts** - The shapes a side-effect producer and a seed export
- **fixtures.ts** - The ids and addresses of the seeded admin and agent users
- **seeds/** - Seed data, one `*.seed.ts` per subject: `init` (the system admin), `organizations`, `attachments`, `lti`, `agent`, `factors`, `counters` and `notifications`, plus the explicit `showcase`. `agent` seeds `agent-test@cellajs.com`, the user agents sign in as, with the admin's memberships; `pnpm seed agent` adds it to a database seeded before it. `factors` gives both the factor their system role needs: the admin the passkeys and authenticator app of `.env`, with MFA on once it gives both, the agent user an authenticator app whose secret nobody keeps. `*.app.*` files are the app's to fill
- **seeds/assets/** - Source files of the seeded attachments, one folder per file with `original` plus optional `thumbnail`, `preview` and `converted` variants; a changed set gets a new version prefix in `seeds/seed-assets.ts`

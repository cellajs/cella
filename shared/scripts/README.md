<!-- review:reviewed by:flipvanhaaren (2026-12-27, 68ec5f3f) -->
# shared/scripts

Repository checks gating commits, PRs, and releases in the template and synced apps. Every script runs directly on Node with type stripping; relative imports must include `.ts`. `check-<subject>.ts` files are runnable commands.

## Commands

| Script | What it does | Who runs it |
| --- | --- | --- |
| `check-config-shape.ts` | Runs config-shape checks using field overrides in `write-template-config.ts`. `template` copies `config.template.ts` over `config.default.ts` like the scaffolder, regenerates the SDK, and runs `pnpm ts` (`--tests` adds sign-in, connections, and SSO federation client suites). `app` switches `config.default.ts` to an app shape (listed arrangements, another feature flag, no `sso` and no federation, stricter member policy), removes `config.template.ts`, and runs core suites to catch template-specific test assumptions. `channels` adds a `project` channel below organization holding attachments, regenerates the module lists and the SDK, and runs `pnpm ts` to catch org-only typing assumptions. Restores edited files from git afterwards (commit changes first). Passes immediately in apps without `config.template.ts`. | `pnpm shape:check template [--tests]` and `pnpm shape:check channels` (CI build-services, every PR); `pnpm shape:check app` (CI app-shape job on every ready PR in a public repository, test job on release and app upgrade PRs). |
| `check-service-boot.ts` | Boots each built service from a standalone copy of `dist` with only its own `dependencies` outside the repo, catching missing image dependencies. Runs backend migrations (provisioning admin), then starts API, CDC, Yjs relay, jobs, MCP, and OAuth services until healthy and stops them. Checks that the API and the jobs service export a query span to a local OTLP receiver. Uses development mode on a scratch test database (dropped afterwards) on dev ports (`DEV_PORT_OFFSET` applies). | `pnpm build`, then `pnpm boot:check` (starts test database); `DATABASE_TEST_PORT=<port> node shared/scripts/check-service-boot.ts` for another server. CI build-services runs it on every PR after build. |
| `write-template-config.ts` | Generates `config.template.ts` (scaffolder template) from `config.default.ts` and declared template overrides (identity, fresh-app defaults, empty federation example). Also renders the app shape in memory: moved fields or paths in `cella/create-cella.json` missing from the template fail the check. No-op in apps without a template. | `pnpm config:write` (before policy table), `pnpm check`, and CI lint on every PR (fails on stale `config.template.ts`). |
| `write-module-lists.ts` | Lists the backend's module declarations, channel and product tables, and product mocks as `*.gen.ts` files, from the files in `backend/src/modules`. A type of the hierarchy without its table or mock is a type error in the list. | `pnpm modules:write`, run by `pnpm install` and first in `pnpm sdk`, `pnpm generate`, and `pnpm dev`. CI lint fails on a stale list. |
| `write-permissions-table.ts` | Generates `shared/config/permissions.gen.md` from the permission engine: policy cells, channel role ranks, elevated roles, organization roles, share-link types, and drafts. Widened cells appear as single changed lines in PR diffs. | `pnpm config:write` (after config template), `pnpm check`, and CI lint on every PR (fails on stale table). |
| `write-review-markers.ts` | `@cellajs/cli` review hook: inserts `review:reviewed` markers, stamps handle, date, and fingerprint when changed to `review:partly` or `review:reviewed`, and updates the `review-count` block in `README.md`. Fails on malformed markers. | lefthook pre-commit (staged files); `pnpm check` runs `--check` across tracked and new files without stamping. |
| `start-database.ts` | Starts the dev Postgres container if not already running. Skipped when `DATABASE_ADMIN_URL` is set in env vars or root `.env` (for developer or testbed databases). | `pnpm dev` and `pnpm seed`, ahead of other services. |
| `stop-stack.ts` | Stops all dev stack processes on this checkout's ports (offset applied) through their pnpm parent: services, Vite, Storybook, Drizzle Studio, and watchers, keeping the database container running. Falls back to process groups if pnpm exited; stops listeners directly on Windows. | `pnpm stop` |

## Other repo tools

Tools living outside this folder:

| Tool | Purpose | Invocation |
| --- | --- | --- |
| Style check (`@cellajs/cli`) | Terminology, docs, comments, and frontend conventions Biome cannot express; exits 1 on findings. Rules and targets: [Style](https://github.com/cellajs/cella-cli#style). | `pnpm cella style [paths…]`, `pnpm lint:fix`, `pnpm check`, and CI lint on every PR. |
| Bundle treemap (`frontend/vite.config.ts`) | Per-module view of shipped frontend chunks to inspect package placement. | `pnpm deps:bundle:analyze` builds with `ANALYZE=true` (`rollup-plugin-visualizer`) and writes `frontend/stats/bundle.html`. |
| knip (`knip.jsonc`) | Unused files and dependencies. App-imported template files sit in `entry`; string-resolved packages (such as pino transport target in `shared/src/telemetry/pino.ts`) sit in `ignoreDependencies`. | `pnpm unused` |

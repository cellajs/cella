---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: minimumServerVersionNum, serverVersionRefusal, postgres:17
---

# A release and the test setup refuse a PostgreSQL server below 17.12

Rebuild the local database images after the upgrade with `pnpm docker` and `pnpm docker:test`, which now build
`backend/db/Dockerfile` each time. Before the first release, check that the production database runs PostgreSQL 17.12
or later: the migrate companion refuses an older server, and so does the backend test setup.

## What & why

`minimumServerVersionNum` (`backend/src/db/server-version.ts`) is compared with `server_version_num` as the first step
of `migrateDatabase` and in `backend/tests/global-setup.ts`. `backend/db/Dockerfile` pins `postgres:17.12`, and both
`pnpm docker` scripts pass `--build`. Why: dev kept the image it built once, and a release ran on whatever minor the
provider offered.

## Blast radius

Every app: a local image built from `postgres:17` before 17.12 fails the backend tests until rebuilt, and a production
server below 17.12 fails every deploy. An app CI that builds the image each run is unaffected. No lens, no cache bump.

## Run

No script: manual.

## Manual steps

1. Run `pnpm docker` and `pnpm docker:test` to rebuild the local images.
2. Rebuild the testbed's image, which `pnpm testbed` starts without a build:
   `pnpm --filter backend compose --profile testbed build db_testbed`. An older one fails the testbed's seed with
   "PostgreSQL 17.11 is below the minimum 17.12".
3. As `admin_role` on production: `SELECT current_setting('server_version_num');` answers `170012` or more before the release.

## Verify

```sh
pnpm docker:test
pnpm check
```

The backend test setup prints no `is below the minimum` line.

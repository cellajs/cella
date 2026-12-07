---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: withRlsTx, DATABASE_YJS_ROLE_PASSWORD, relayGrants, yjs_role
generate: true
---

# The Yjs relay logs in as its own role, `yjs_role`

Run `pnpm generate` after the upgrade. A deployed relay and release companion now need
`DATABASE_YJS_ROLE_PASSWORD`, which `cella/infra/description.yml` declares and the engine generates. Relay code of the
app that reads or writes a table beyond the relay's map fails with 42501, and a relay test that plays the API through
the relay's `withRlsTx` moves to a runtime-role transaction.

## What & why

`createDbRoles` (`backend/scripts/db/create-db-roles.ts`) creates `yjs_role` as the admin connection, and
`classifyRlsTables` (`10-rls.migration.ts`) returns `relayGrants`: its documents, update log and rate limits, and
reads of product rows, channels below the organization, memberships and tenants. `99-verify` asserts that map in both
directions, a pinned `search_path` and no definer or EXECUTE in `public`. The relay derives its URL from
`DATABASE_URL`. Why: a relay running as the runtime role could write every table the API writes.

## Blast radius

Every app at its next deploy: `pnpm generate` writes a side-effects migration, and a deployed relay without the
password refuses to start. An app that never changed the relay or pinned the infra description changes nothing else.
No lens, no wire change.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder.
2. If the app pins `cella/infra/description.yml`, copy the `DATABASE_YJS_ROLE_PASSWORD` entry of `runtimeSecrets` into it.
3. On a managed database whose admin login cannot create a role, create `yjs_role` with `LOGIN` and that password by hand before the deploy.
4. Give an app table the app's relay code uses an entry in `relayGrants`, with only the privileges that code uses.
5. In relay tests, run the API's writes in a runtime-role transaction (`asBackend` in `yjs/src/tests/integration/seed.ts`), never through the relay's `withRlsTx`.

## Verify

```sh
pnpm generate
pnpm --filter yjs-worker test   # no test fails with permission denied (42501)
pnpm check
```

After the deploy, `SELECT usename FROM pg_stat_activity WHERE application_name LIKE 'yjs-log-listener:%'` shows
`yjs_role`, and a description edited in the app saves.

---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: realtime/sync-priority, realtime/sync-service, runSyncService
---

# Organization and tenant ids come from query/basic, and the background fill has its own file

`getRouteOrganizationId`, `resolveQueryOrgTenantIds` and `getTenantIdForOrg` move from `~/query/realtime/sync-priority`
to `~/query/basic/org-tenant-ids`. `~/query/realtime/sync-service` is `~/query/realtime/background-fill`, and its
`runSyncService` is `runBackgroundFill`. An app re-points those imports, chiefly the one in each product module's `query.ts`.

## What & why

`sync-priority.ts` holds the sync priority alone (`getSyncTier`, `isViewingChannel`, `tierBackground`), and a product
module reads its organization and tenant ids from the query helpers, which every app copies with the reference module.
The fill that seeds offline caches once the stream is live is named alike in code and docs: `runBackgroundFill`,
logging as `[BackgroundFill]`.

## Blast radius

Every app with a product module copied from the reference module: its `query.ts` imports `resolveQueryOrgTenantIds`
from the old path, which the compiler flags. A `vi.mock('~/query/realtime/sync-priority', …)` that mocks a moved
function is a string the compiler does not check. No wire, cache or schema change.

## Run

No script: manual.

## Manual steps

1. Import `getRouteOrganizationId`, `resolveQueryOrgTenantIds` and `getTenantIdForOrg` from `~/query/basic/org-tenant-ids`; an import that also names `getSyncTier`, `isViewingChannel` or `tierBackground` splits in two.
2. A test that mocks `~/query/realtime/sync-priority` for a moved function mocks `~/query/basic/org-tenant-ids` for it.
3. Import `runBackgroundFill` from `~/query/realtime/background-fill` where the app called `runSyncService`.

## Verify

```sh
pnpm check
```

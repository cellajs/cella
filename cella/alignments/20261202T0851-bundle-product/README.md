---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: bundleDaysAfterReady, unfinishedBundleDays, bundlesTable, bundlesCanonicalOptions
generate: true
---

# Every app declares the bundle product

The template ships `bundle`, an export an organization admin stores on the server. An app declares it in `shared/config`
(hierarchy, permissions, a quota, two retention periods), registers its table in `product-tables.app.ts`, its module in
`modules.app.ts` and its list in `entity-sync-queries.app.ts`, then runs `pnpm generate` for the `bundles` table.

## What & why

The export dialog (`frontend/src/modules/bundle`) zips a channel in the browser or, with its files, on the server through
Transloadit. A stored export is a `bundles` row under the organization that only its creator reads and deletes. Retention
removes it `bundleDaysAfterReady` days after it is ready, or `unfinishedBundleDays` after it stalls.
`table-writer.app.ts` arrives as a stub that writes CSV tables.

## Blast radius

Every app: the bundle module names `bundle` as a product type, so the typecheck fails until the hierarchy declares it.
`isSwitchOn({ product: 'bundle' })` hides it. A new table and its side effects; no lens, no `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `shared/config/hierarchy-config.ts`: `.product('bundle', { parent: 'organization' })` after the other products.
2. `shared/config/permissions-config.ts`: a `case 'bundle'` that gives organization admins `{ create: 1, read: 'own', delete: 'own' }` and every other role nothing.
3. `shared/config/config.default.ts`: a `bundle` quota (the template's is 50), and `bundleDaysAfterReady: 7` and `unfinishedBundleDays: 1` under `retention`.
4. `backend/src/db/product-tables.app.ts`: `bundle: () => bundlesTable`, imported from `#/modules/bundle/bundle-db`.
5. `backend/src/modules.app.ts`: `import '#/modules/bundle/bundle-module';` (`modules.test.ts` fails without it).
6. `frontend/src/entity-sync-queries.app.ts`, in the organization case: push `bundlesCanonicalOptions({ tenantId, organizationId: targetEntityId })` when `isSwitchOn({ product: 'bundle' }) && mayCreateBundleIn(targetEntityId)`. Nothing flags a missing entry: the exports card then reads its list only when it opens.
7. `pnpm generate`: the `bundles` table, then a side-effects migration with its RLS, retention and counter rules. No hand-written SQL.
8. Optional: `frontend/src/modules/bundle/table-writer.app.ts` stays `undefined` for CSV tables; `null` writes none; a loader sets the app's own writer.

## Verify

```sh
pnpm generate
pnpm --filter backend exec vitest run src/modules.test.ts tests/security/bundles.test.ts tests/retention-schedule.test.ts
pnpm check
```

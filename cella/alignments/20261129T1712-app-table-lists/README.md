---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: appRlsTables, appUnloggedTables, appSweepRules, appEntries, sweepRules, unloggedTables, additionalRlsTables
generate: true
---

# The migrations and the backend build read four more app lists

The pinned `backend/src/db/product-tables.ts` exports `appRlsTables`, `appUnloggedTables` and `appSweepRules`, and the
pinned `backend/src/bundle-config.ts` exports `appEntries`. An app adds the four exports, empty or with the entries it
added to the template's `10-rls`, `10-unlogged` and `10-retention` producers or to `backend/rolldown.config.ts`.

## What & why

The RLS producer puts `appRlsTables` under RLS beside the Yjs tables. The UNLOGGED producer converts
`appUnloggedTables` after `rate_limits`. `apply_retention()` runs `appSweepRules` after cella's `sweepRules`, typed
by the new `SweepRule` in `backend/src/tables.ts`. The backend build bundles `appEntries` beside `main.js`. The RLS
block revokes every runtime grant first: an app's non-entity tenant table had no list to join, only an edit of the
producer.

## Blast radius

Every app: the template's producers import the new exports, which a pinned copy lacks. With empty lists, `pnpm generate`
writes the same side-effects SQL and the build the same bundles. No lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Add `appRlsTables`, `appUnloggedTables` (both `string[]`) and `appSweepRules` (`SweepRule[]` from `#/tables`) to `backend/src/db/product-tables.ts`, empty unless the app edited the three producers.
2. Not caught by the typecheck: `backend/rolldown.config.ts` is outside every tsconfig. Add `export const appEntries: Readonly<Record<string, string>> = {};` to `backend/src/bundle-config.ts`, or the backend build fails.
3. Move the tables and rules an app added to `10-rls.migration.ts`, `10-unlogged.migration.ts` or `10-retention.migration.ts` into the new lists, and the entries it added to `backend/rolldown.config.ts` into `appEntries`. Then revert those files to the template's text.
4. Run `pnpm generate`. With the same entries the side-effects migration is unchanged. Moving a table between lists writes a new one.

## Verify

```sh
pnpm generate
pnpm --filter backend build
pnpm check
```

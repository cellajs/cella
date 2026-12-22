---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: productBindings, boundRowsWhere, findBoundHosts, lockBoundHostsOf, boundCounter, isBoundRow, boundHostIdOf
---
<!-- review:unreviewed -->

# Product bindings and bound rows are gone

`appConfig.productBindings` is gone, and with it every bound row: a product row is decided from its own row. Delete
`productBindings` from the app's config. An app that declared a binding removes its uses of the names in `grep`, drops
the `touch_bound_host_*` triggers and functions in a migration of its own before either column, and gives each row
that read through a host a home channel of its own or deletes it.

## What & why

A product binding let a row of one product type be read wherever one host row of another type was read. No
replacement follows: the checks (`checkAccess`, `checkAccessPerRow`, `checkAccessPerActor`, `requireCanCreate`,
`resolveRowHome`) take no host, `PermissionRules` holds no `productBindings`, and lists, counters, the stream and
notifications treat every product row alike. `existingRowColumns` moved to `shared/testing/existing-row-columns`, and
`unboundColumns` is gone. One rule per row keeps every reader of permissions on the same path.

## Blast radius

Breaking for an app that names `productBindings` or a removed helper; the compiler names each site. An app that
declared no binding only deletes the empty config key. An app that declared one has database work. No wire or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Delete `productBindings` and the `ProductBinding` import from `shared/config/config.default.ts` and any mode config.
2. Drop the trailing host argument from each `checkAccess`, `checkAccessPerRow`, `checkAccessPerActor`, `getDecision`, `getDecisionsPerRow`, `getDecisionsForAccesses` and `requireCanCreate` call, and the `host` option of `resolveRowHome`.
3. Replace an import of `shared/testing/unbound-columns` with `existingRowColumns` from `shared/testing/existing-row-columns`; drop each `unboundColumns` spread.
4. An app that declared a binding: delete its routes and queries on `boundRowsWhere`, `findBoundHosts`, `lockBoundHostsOf`, `isBoundRow`, `boundHostIdOf` and the host's `boundCounter`.
5. Same app: in a migration of its own, drop the `<table>_touch_bound_host_*` triggers and the `touch_bound_host_<table>()` function first, then the bound host column and `boundCounter`; a trigger left behind fails every write of its table. A migration that drops a whole product table also drops its `queue_deleted_storage_<table>()` function, which the side effects no longer replace.
6. Same app: a formerly bound row is decided by its home channel and its own type's cells, and shows in its type's lists. Move each to a channel of its own whose roles fit its readers, or delete it; then run `pnpm sync rebuild` once CDC runs the release, as the counters now count those rows.

## Verify

```sh
pnpm generate
pnpm check
```

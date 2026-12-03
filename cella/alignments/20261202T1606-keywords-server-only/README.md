---
breaking: true
clientCacheBump: true
caughtBy: nothing
grep: keywords, withoutAssemblies, registerDescriptionColumns, registerDescriptionDerivation
---

# Product rows answer without `keywords`

Serve each select and returning of the app's own product tables whose rows answer with `servedColumns(table)`, or
pass a row read whole through `servedRow(table, row)` before it answers. Drop every client read and registration of
`keywords`, and an export entry for it where its type refuses one. `withoutAssemblies` is gone: `servedRow`.

## What & why

`keywords`, the search column `productColumns` gives every product table, is now in `serverOnlyColumns` beside
`secretColumns`. `createSelectSchema`, `servedColumns`, the new `servedRow` and the CDC row image leave it out: no
response, stream payload or MCP tool answer carries it, and server search still filters on it in SQL. A client
searches the description it already holds: the column only added weight to every answer. Dropping a required response
property is a breaking OpenAPI change, so `clientCacheVersion` rose.

## Blast radius

Apps with products of their own. The compiler flags a client read of `keywords`, which the SDK drops. An own query
answering whole rows still sends it: the inherited `server-only-columns.test.ts` catches lists and single reads, and
only reading finds the rest. A row from `getValidProduct` no longer holds `keywords`, though its type still names it, as
its secret columns already were: an own read of `row.keywords` on it gets `undefined`. No lens and no database change.

## Run

No script: manual.

## Manual steps

1. Each select or returning of an own product table whose rows answer (lists, single reads, creates, updates, merges, MCP tools, public and link reads): `.select(servedColumns(table))`, or the row it read or wrote whole for the server's own use answers through `servedRow(table, row)`, as attachment's create and update operations do.
2. Each response mock built from an insert mock: `servedRow(table, mockX(key))`, as `mockAttachmentResponse` does.
3. Client: delete `'keywords'` from each `registerDescriptionColumns` list and each list of derived description fields, a `registerDescriptionDerivation` that derives nothing else, and every read of `row.keywords` the typecheck flags.
4. Export: delete a `keywords` entry of an own bundle section where its type now refuses the key.
5. A copied `withoutAssemblies(row)` becomes `servedRow(bundlesTable, row)`.
6. Raise `clientCacheVersion` in the app's `shared/config/config.default.ts` by one.

## Verify

```sh
pnpm check
pnpm unused
```

Then send each own product write (create, update and any custom action) and read its raw body: no `keywords` key at
any depth. Add those routes to a test beside `backend/tests/server-only-columns.test.ts`, whose cases must pass.

---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 74809771) -->

# A query that reads one row says it can find none

About 80 template query functions that read, update or delete one row (`findUserById`, `findServedUserById`,
`updateUser`, `updateTenant`, `updateOrganization`, `updateAttachment`, `findOrganizationByTenant` and their siblings
in the `*-queries.ts` files) now return `T | undefined`. An app's own call that uses the row answers the miss. The
request variable `archivedChannelIds` is typed present, as `organization` is.

## What & why

`const [row] = await query; return row` typed a row as always there, because the compiler does not check an index
read. A caller that skipped the miss crashed or went on with a stale row. These functions now return `rows.at(0)`.
Template callers answer the miss: 404 `not_found` after an update that matched no row, 401 `no_session` through
`readSignedInUser` when the signed-in account is gone. `Env['Variables'].archivedChannelIds` and `OrgContext` require
the set `orgGuard` provides.

## Blast radius

App code that calls one of these functions and reads the result without a check fails the typecheck. So does a
hand-built `OrgContext` or request context without `archivedChannelIds`. No database, lens, spec or cache change. An
app that calls them from template files only is unaffected.

## Run

No script: manual.

## Manual steps

1. For each `'x' is possibly 'undefined'` on a query result, answer the miss where the row is used: `if (!row) throw new AppError(404, 'not_found', 'warn', { entityType })`, after `requireNoWriteBetween` for an update that carries preconditions.
2. A call that only needs the id it passed in drops the returned row.
3. An app's own one-row query returns `rows.at(0)`, never a destructured first element.
4. A context an app builds by hand for an `OrgContext` adds `archivedChannelIds` (`loadArchivedChannelIds`).

## Verify

```sh
pnpm check
pnpm test:registry
```

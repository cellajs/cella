---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: draftVisibleTo, draftChannelVisibleTo, DraftChannelRow, ownDraftsWhere, publishedWhere, drafts
---

# The permission engine decides drafts

`checkAccess`, `checkAccessPerRow` and `checkAccessPerActor` apply the draft rules: a draft product is missing to everyone but its author, system admins included, and a draft channel to everyone but a member of it and whoever may update it. A product declares drafts in the hierarchy (`.product('attachment', { parent, drafts: true })`), the backend refuses to start when a product table's `publishedAt` disagrees with that declaration, and the engine throws on a row of such a type that lacks `publishedAt`. `draftVisibleTo` and `draftChannelVisibleTo` are gone, and the author's own drafts read through `ownDraftsWhere(ctx, table)` of `backend/src/permissions/readable-rows.ts`, which holds them among the rows the caller's grants reach. The list condition already leaves drafts out (`listedProductsWhere`, alignment `20261208T0114-product-read-builders`). A draft channel now also shows to a non-member who may update it through a row condition (its creator under `update: 'own'`) or through read and update granted at different levels; nobody lost access.

## What & why

Lists hid drafts through one predicate and single reads through a check beside the engine at about ten call sites, which a new path could forget: the Yjs relay, the presign, notifications, bulk splits and channel signals each repeated it. Now the one engine decides, and the frontend's `useCan` agrees with it.

## Blast radius

Every app product type whose table spreads `publishedColumn`, and app code that called the removed helpers or narrowed a select to columns without `publishedAt`. No `clientCacheVersion` bump, no lens, no database change.

## Run

No script: manual.

## Manual steps

1. In `shared/config/hierarchy-config.ts`, add `drafts: true` to each product whose table spreads `publishedColumn`. The backend names each missing one at start.
2. Delete each `draftVisibleTo(row, actorId)` and `draftChannelVisibleTo(...)` call beside a permission check: the check decides the draft now.
3. A query that reads the author's own drafts beside a list ORs `ownDraftsWhere(ctx, table)` with `listedProductsWhere(ctx, table)`, as `mark-seen.ts` does. `ownDraftsWhere(table, actorId)` of `db/utils/draft-rows.ts` is gone: it held no grant.
4. Each select whose row reaches `rowToCheck` or `rowToCheckFrom(..., { fields })` for a type with drafts includes `publishedAt`; a test fixture of such a row spreads `unboundColumns(type)`, which sets it. The client's `useCan` is exempt: it marks its row `served`, and a cached row without `publishedAt` reads as published. A create is exempt too: `canCreateEntity` reads the values as the insert writes them, a product's absent `publishedAt` as a draft of the caller's and a channel's as published.
5. raak: declare `drafts: true` on `task`; `list-tasks.ts`'s own-drafts mode (`draftsOf`) reads `ownDraftsWhere(ctx, tasksTable)` in place of `task/helpers/drafts.ts`, and the `publishedWhere` copies in `task-queries.ts` and `get-unseen-task-ids.ts` go where the query reads through `listedProductsWhere`.

## Verify

```sh
pnpm check
DATABASE_TEST_PORT=<port> pnpm -C backend exec cross-env TEST_MODE=core vitest run src/permissions
```

The backend starts, `grep -rn "draftVisibleTo\|draftChannelVisibleTo" backend/src yjs/src` finds nothing, and another member's draft answers 404 to a get and is absent from their list.

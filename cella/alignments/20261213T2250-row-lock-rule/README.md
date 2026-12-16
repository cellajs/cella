---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: preconditionWhere, requireNoWriteBetween
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 5fd45ea8) -->

# A conditional write reads its row with a lock: `preconditionWhere` and `requireNoWriteBetween` go

An op behind an `If-Match` route reads its row with `getValidProduct` or `getValidChannel` and `{ forUpdate: true }`,
inside the `tenantWrite` that writes it. `preconditionWhere` leaves the update query's `where`, and the
`requireNoWriteBetween` call after the update goes.

## What & why

Two mechanisms kept a write from passing a stale tag: a row lock held from the read, and the tag's `updatedAt` in the
update's `where` with a check after it. The lock alone closes the race, so `#/core/preconditions` loses
`preconditionWhere`, `requireNoWriteBetween` and the pinned tag. `requirePreconditions` throws when an action other than
`read` compares a tag without the lock.

## Blast radius

Every app with a single-row write of its own. Backend only: no API, database or `clientCacheVersion` change. The
compiler names the removed imports. A write that reads its row unlocked answers 500 to a request with `If-Match`, which
only the inherited `conditional-writes.test.ts` finds.

## Run

No script: manual.

## Manual steps

1. Not caught by the compiler. Every `getValidProduct` or `getValidChannel` for an action other than `read`, in an op behind a `/{<type>Id}` route, runs inside the op's `tenantWrite` with `{ forUpdate: true }`: a channel update that never took the lock is the usual miss.
2. Caught by the compiler. Delete each `requireNoWriteBetween` call.
3. Caught by the compiler. In each `update<Type>` query: drop `preconditionWhere(ctx, table)` from the `where`, and the sentence about it from the comment.
4. An op that read unlocked and wrote in a later transaction becomes one `tenantWrite`: `update-attachment.ts` and `update-organization.ts` show the form.
5. A read-only action behind `If-Match` (a download, a refresh) keeps its unlocked read: `requirePreconditions` compares it as before.

## Verify

```sh
pnpm check
pnpm --filter backend exec vitest run tests/conditional-writes.test.ts
```

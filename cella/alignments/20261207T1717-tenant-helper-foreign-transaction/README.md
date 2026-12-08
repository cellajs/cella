---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: writeTransaction, tenantRead, tenantContext
---

# A tenant helper refuses a transaction it did not open

`tenantRead` and `tenantContext` throw when `ctx.var.db` is a transaction no tenant helper opened, such as one of
`writeTransaction`, `ctx.var.db.transaction` or `baseDb.transaction`. An app that calls a tenant helper inside such a
transaction opens the tenant helper first and runs the whole write inside it, or moves the tenant read out.

## What & why

A tenant helper joins only the tenant transactions it opened. Inside any other transaction it took a second pooled
connection, which missed the outer write's uncommitted rows, outlived its rollback and could wait forever on its
locks. The helper now refuses.

## Blast radius

Breaking in behaviour for app code that calls `tenantRead` or `tenantContext` with a context built on a transaction
that `writeTransaction` or `.transaction()` opened: the request answers 500. Typecheck and lint find nothing. An app
that calls tenant helpers only with a request's context is unaffected. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Find each call of `tenantRead` or `tenantContext`, direct or through a template helper such as `getValidProduct`, `partitionByPermission` or `checkIdempotency`, whose context comes from a `writeTransaction` callback or a `.transaction()` callback.
2. A write that changes product rows or a channel's rows: replace the outer transaction with `tenantContext(ctx, fn)`, which emits the write context itself; a channel update that dispatches `<channel>.updated` passes `{ includeDeleted: true }`.
3. A read that needs none of the outer write's rows: run it before or after that transaction, on the request's context.

## Verify

```sh
pnpm check
```

Request each write path step 1 found: it answers as before, and no answer is a 500 whose log names `Tenant transaction
refused: the context is in a transaction no tenant helper opened`.

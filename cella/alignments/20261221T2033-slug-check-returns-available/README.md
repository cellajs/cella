---
breaking: true
clientCacheBump: true
caughtBy: nothing
grep: checkSlug, checkSlugOp, check-slug
---
<!-- review:unreviewed -->

# The slug check returns whether a slug is available

`checkSlug` (`POST /tenants/{tenantId}/~check-slug`) returns `200 { available: boolean }` for a free and a taken slug alike. App code that calls it reads `available` and deletes the `catch` that took a 409 for a taken slug. `checkSlugOp` returns `{ available }`.

## What & why

The route returned 204 for a free slug and a 409 without a problem body for a taken one. Callers caught an error to read a result and turned off its toast. A taken slug is a value, not an error: the route now returns it in the body, and `slugAvailabilityQueryOptions` returns the boolean.

## Blast radius

Only an app that calls `checkSlug` or `checkSlugOp` from its own files; the template files carry every template caller. The compiler names a read of `.free`, not a `catch` of a 409 that no longer comes. Bumps `clientCacheVersion`; no database change.

## Run

No script: manual.

## Manual steps

1. In app code that calls `checkSlug`, read `available` from the response, and delete the `catch` of a 409 and the `suppressGlobalErrorToast` set for it.
2. Read `checkSlugOp(...).available` where app code read `.free`.

## Verify

```sh
grep -rn "checkSlug" frontend/src backend/src --include=*.ts --include=*.tsx   # no catch of a 409 beside a call
pnpm check
```

In a create form with a slug field, a taken slug shows the red ring and a free one the green ring, with no error toast.

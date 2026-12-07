---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: x-guard
---

# A guard chain proves who acts or is public

`createXRoute` refuses at load a route whose `xGuard` holds no guard that `provides: ['actor']` and no `publicGuard`,
and a chain where no guard declares `security`. An app route with `xGuard: []` takes `[publicGuard]` or an
authenticating guard. An app guard built with `xMiddleware` that proves who acts declares `provides` and `security`.

## What & why

`xGuard: []` loaded and was documented as cookie auth, while nothing authenticated the caller. A route behind a switch
that is off in tests passed every check and opened in production. `publicGuard` now provides `public`, and a chain must
provide `actor` or `public`. The cookie fallback for a chain without `security` is gone.

## Blast radius

Breaking only for an app with an empty `xGuard` or a guard of its own: the route module throws at load, which
`pnpm check` reports while it generates the OpenAPI document. An app on the template's guards sees no change. No
database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. A route that throws `[routes] <operationId> ...: no guard in xGuard proves who acts`: start its `xGuard` with the guard that authenticates its caller, or use `[publicGuard]` and verify a signature in the handler, as the LTI and OAuth protocol routes do.
2. An app guard that throws `no guard in xGuard declares the schemes it accepts`: give its `xMiddleware` the `security` it accepts and `provides: ['actor']`.

## Verify

```sh
pnpm check
```

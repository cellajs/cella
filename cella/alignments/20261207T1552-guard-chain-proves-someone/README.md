---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: x-guard
---

# A guard chain proves who acts or is public

`createXRoute` refuses at load a route whose `xGuard` does not start with a guard that `provides: ['actor']` or with
`publicGuard`, and one whose first guard declares no `security`. An app route with `xGuard: []` takes `[publicGuard]`
or an authenticating guard. An app guard built with `xMiddleware` that proves who acts declares `provides` and
`security`. A cache or limiter declares the context it reads (`requires`) as a guard does, and a route that lists one
without the guard that sets that context is refused at load: a limiter keyed on the actor alone, `insertEntityLock`
(the tenant) and `sharedRangeAnswers` (the tenant and the organization).

## What & why

`xGuard: []` loaded and was documented as cookie auth, while nothing authenticated the caller. A route behind a switch
that is off in tests passed every check and opened in production. `publicGuard` now provides `public`, and a chain's
first guard must provide `actor` or `public`: its `security` is the route's. The cookie fallback for a chain without
`security` is gone. A limiter keyed on the actor alone answered 400 to every request of a public route, and the create
lock and the range cache did nothing on a route without their context.

## Blast radius

Breaking only for an app with an empty `xGuard`, a guard of its own, a chain that starts with a guard other than the
one that proves who acts, or a cache or limiter on a route without the guard it reads from: the route module throws at
load, which `pnpm check` reports while it generates the OpenAPI document. An app on the template's guards, in the
template's order, sees no change. No
database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. A route that throws `[routes] <operationId> ...: xGuard does not start with a guard that proves who acts`: start its `xGuard` with the guard that authenticates its caller, or use `[publicGuard]` and verify a signature in the handler, as the LTI and OAuth protocol routes do.
2. An app guard that throws `<guard> declares no schemes it accepts`: give its `xMiddleware` the `security` it accepts and `provides: ['actor']`.
3. A route that throws `<middleware> reads the <context> that an earlier guard sets`: add the guard that sets it to `xGuard`, or take the cache or limiter off the route.

## Verify

```sh
pnpm check
```

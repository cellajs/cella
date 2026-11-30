---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: routesWithoutLimiter, routesWithoutPreconditions, appGateExceptions
---

# The app's gate exceptions have a file of their own

An app creates the pinned `backend/src/core/app-gate-exceptions.ts`, which `x-routes.ts` imports, and pins it in
`cella/cella.config.ts`. It names its own routes that a template gate lets through, each with its reason: a route
without a limiter in `routesWithoutLimiter`, a route at a channel or product id that answers no entity in
`routesWithoutPreconditions`.

## What & why

An app route could pass the limiter gate only by an entry in the template's `route-guards.test.ts`, and a route at
`/{<entity>Id}` that cannot answer an entity tag only by moving the id out of its path.
`appGateExceptions` maps an operationId to its reason per gate. `createXRoute` gives a route in
`routesWithoutPreconditions` no `ETag` or `If-Match`, `route-guards.test.ts` adds `routesWithoutLimiter` to its own
list, and each test refuses an entry its gate would not refuse.

## Blast radius

Every app: a new pinned file never arrives with the upgrade, and `x-routes.ts` fails to compile without it. An app
that added no entry to the template's gate tests copies the empty file. No lens, database or `clientCacheVersion`
change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Copy `backend/src/core/app-gate-exceptions.ts` from the template as it is, with both lists empty.
2. Add `'backend/src/core/app-gate-exceptions.ts'` to `overrides.pinned` in the app's `cella/cella.config.ts`.
3. Move each entry the app added to `routesWithoutLimiter` in `backend/tests/security/route-guards.test.ts` into `appGateExceptions.routesWithoutLimiter`, and take the template's copy of that test.
4. A route whose id the app moved into a request body to pass `backend/tests/conditional-writes.test.ts` may take the id back into its path, with an entry in `routesWithoutPreconditions` saying why it answers no entity.

## Verify

```sh
pnpm --filter backend ts
pnpm --filter backend exec vitest run tests/security/route-guards.test.ts tests/conditional-writes.test.ts
pnpm check
```

---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 1adf4f6b) -->

# A handler's context holds what its guards set

A handler's `ctx.var` now holds only what the guards in its route's `xGuard` set, and the variables a guard sets
(`user`, `tenant`, `organization` and their siblings) are optional in `Env`. An app's operation types the context it
reads, a helper that a guarded handler calls takes `RequestContext` in place of `Context<Env>`, and an app's own `x!`
outside tests is replaced.

## What & why

`Env['Variables']` typed every guard variable as present on every route. A handler behind `[userGuard]` alone could
read `ctx.var.organization` and crash. `xMiddleware` now carries what a guard `provides`, and `createXRoute` types the
handler's context from the chain. `UserContext` holds what `userGuard` sets and no longer the tenant or organization.
Biome's `noNonNullAssertion` is an error outside tests.

## Blast radius

App code fails the typecheck where an operation typed `UserContext` reads tenant or organization fields, where a
handler passes its `ctx` to a helper typed `Context<Env>`, where code outside a guard chain reads a guard variable,
and at each `x!` outside tests. No database, lens, spec or cache change.

## Run

No script: manual.

## Manual steps

1. An operation that reads the organization takes `UserContext & OrgContext`; one that reads the actor's tenant takes `UserContext & ActorContext`. Add no context type of your own.
2. A helper that only reads `ctx.var` takes the operation context it needs (`DbContext`, `ActorContext`, `OrgContext`, `UserContext`).
3. A helper that reads the request or answers takes `RequestContext`, and `RequestContext & UserContext` (or `& OrgContext`) when it also reads what a guard sets. `Context<Env>` stays only where no guard ran: a route behind `publicGuard`, a guard's own code.
4. A guard of your own lists what it sets in `provides` and what it reads in `requires`: its handler's context then holds exactly the `requires` variables.
5. A handler error that names a missing variable means the route's `xGuard` lacks the guard that sets it: add the guard, never a check in the handler.
6. Code outside a guard chain (an error handler, a logger, a hook on the root app) reads a guard variable as possibly absent and answers that case.
7. A context built by hand in a test holds the variables its operation's type names; a stub of a Hono context is cast to `RequestContext`.
8. `tenantRead` on a route without `tenantGuard` passes `organizationId` as a `string`: narrow an optional id before the call.
9. Replace each `x!` outside tests: narrow where the value enters, throw a named error where a rule the type cannot carry is broken, or fix the type at its declaration. Never run `biome check --write --unsafe` with the rule's `fix` setting removed: the fix rewrites `x!.y` to `x?.y`.

## Verify

```sh
pnpm check
pnpm test:registry
```

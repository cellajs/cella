---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: normalizeBody, shared/schema-evolution, defineLens, lens:check, resolveNormalizedUpdateOps, x-client-version
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 0c553a0e) -->

# The lens system goes: a channel contract loses `normalizeBody`

`shared/src/schema-evolution/`, `lens:check` and the package `dobajs` are gone, and `evolutionContract.channel()` no longer returns `normalizeBody`. An app takes the `normalizeBody` call out of each channel module's create and update operation and uses the body as it arrives. `evolutionContract`, its path and every other method it returns stay as they are.

## What & why

No lens ever shipped, in the template or in an app, and a breaking release already drops an older client cache through `appConfig.clientCacheVersion`. The lens engine, its pass over cached rows at boot, the widened body schemas, the `x-client-version` header and the `lens.*` and `schema.*` metrics are removed. `resolveUpdateOps`, `resolveServerUpdateOps`, `createUpdateSchema` and `createUpdateItemSchema` lose their `entityType` argument, and `pnpm test:registry` fails an entity type without a contract.

## Blast radius

Every app with a channel module of its own: one call per create and update operation, flagged by the typecheck. No migration, no `clientCacheVersion` bump: a stored `schemaVersion` is ignored. A dashboard that reads the `lens.*` or `schema.*` metrics gets nothing from them.

## Run

No script: manual.

## Manual steps

1. In each channel module's create and update operation, replace `<name>Contract.normalizeBody(body)` with `body`.
2. Drop the `entityType` argument from a direct call of `resolveUpdateOps`, `resolveServerUpdateOps`, `createUpdateSchema` or `createUpdateItemSchema`; the contract's own methods keep their arguments.
3. Take `pnpm --filter shared lens:check &&` out of the `check` script in `package.json`, and the lens step out of `ci.yml`, where the upgrade left them.
4. An app with an entry in `shared/src/schema-evolution/lens-list.ts` stops here and reports it upstream: no app is known to have one.

## Verify

```sh
pnpm check
pnpm test:registry
```

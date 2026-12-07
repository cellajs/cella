---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: getPolicyPermissions
---

# A channel role is set once per type, and the matrix has one reader

`getPolicyPermissions` is gone from `shared`. App code reads a cell through `` buildPolicyIndex(policyMatrix, entityType).get(`${channelType}:${role}`) ``.
`configurePermissions` refuses at load a channel role set twice on one entity type: an app's `permissions-config.ts`
sets each one in a single call.

## What & why

A second call for one channel role added a second entry. The engine kept the last and `getPolicyPermissions`, which the
list scopes and the LTI admission check read, kept the first: a list could show rows the row check refuses. The setter
now throws on the second call, and every reader goes through the engine's `buildPolicyIndex`.

## Blast radius

Breaking for an app that calls `getPolicyPermissions` (a frontend helper or a test): the typecheck names each site. An
app whose permissions config sets a channel role twice fails at load. No migration, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Replace `getPolicyPermissions(getEntityPolicies(policyMatrix, type), channelType, role)` with `` buildPolicyIndex(policyMatrix, type).get(`${channelType}:${role}`) ``.
2. Where `permissions-config.ts` calls one `channels.<channel>.<role>(…)` twice for one entity type, merge both into one call with the cells the app means.

## Verify

```sh
pnpm check
```

---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: getPolicyPermissions, roles.all
---

# A channel role is set once per type, in an order its cells agree with, and the matrix has one reader

`getPolicyPermissions` is gone from `shared`. App code reads a cell through `` buildPolicyIndex(policyMatrix, entityType).get(`${channelType}:${role}`) ``.
`configurePermissions` refuses at load a channel role set twice on one entity type, and a role order the cells
contradict: an app's `permissions-config.ts` sets each one in a single call, and its `hierarchy-config.ts` lists each
channel's roles most to least privileged, the elevated ones first.

## What & why

A second call for one channel role added a second entry, which the engine and the list scopes read differently: the
setter now throws on it, and every reader goes through `buildPolicyIndex`. A channel's declared role order is the rank
`mayGrantRole` and the least-role fallbacks read, and nothing tied it to the cells: the load now refuses an order they
contradict. The template organization lists `['admin', 'member']`, never `roles.all`.

## Blast radius

Breaking for an app that calls `getPolicyPermissions` (the typecheck names each site), sets a channel role twice, or
orders a channel's roles against its cells: its config fails at load, in every process and test. No migration, lens
or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Replace `getPolicyPermissions(getEntityPolicies(policyMatrix, type), channelType, role)` with `` buildPolicyIndex(policyMatrix, type).get(`${channelType}:${role}`) ``.
2. Where `permissions-config.ts` calls one `channels.<channel>.<role>(…)` twice for one entity type, merge both into one call with the cells the app means.
3. Where `hierarchy-config.ts` passes `roles.all` to a channel, list its roles most to least privileged, the elevated ones first.
4. Where the load names a role holding a channel or `user` cell a role declared before it lacks, reorder the roles or give the earlier role the cell.
5. Where the load names the least role holding a cell another role lacks, give that cell to every role of the channel or take it from the least one.

## Verify

```sh
pnpm check   # its sdk step loads the permissions config
```

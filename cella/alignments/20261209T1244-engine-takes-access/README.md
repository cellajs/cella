---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: getAllDecisions, mayAssignRole, PermissionCheckOptions, served
---

# The permission engine takes the access whole

`getAllDecisions(policies, access, rows, options?)` and `mayAssignRole(access, assignment, allows, options?)` take an
`EngineAccess` (`{ bindings, actorId?, shareCode? }`) where they took a bindings array, and `PermissionCheckOptions`
loses `actorId` and `shareCode`. `RowToCheck.served` is gone. An injected `hierarchy` brings no product bindings.

## What & why

`readGrantsOf` and `channelReadGrantsOf` took the access whole, while `getAllDecisions` and `mayAssignRole` split it
into a bindings array and the same fields in their options. `HierarchyOverrides` now holds `productBindings`, which
`resolveHierarchy` reads: the override, none under an injected `hierarchy`, else the app's. `toCheckFor` in
`frontend/src/modules/entities/use-can.ts` gives a cached row without `publishedAt` a published stand-in.

## Blast radius

Template test files call these in raak and projectcampus (`app-matrix-parity`, `membership-helpers`,
`lti-nested-roles`, `bound-rows`, `policy-defaults`, the fixtures); the upgrade replaces them. An app's own call is
caught by the compiler. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. An own `getAllDecisions(policies, bindings, row, { actorId, shareCode, ...rest })` becomes `getAllDecisions(policies, { bindings, actorId, shareCode }, row, rest)`.
2. An own `mayAssignRole(bindings, ...)` passes `{ bindings, actorId }`, and its `allows` passes `{ ...access, bindings }` to `getAllDecisions`.
3. Drop `productBindings: []` beside an injected `hierarchy`: it is the default there.
4. An own `RowToCheck` with `served: true` drops it and, for a type with drafts, gives `fields.publishedAt` a non-null value when the row has none.

## Verify

```sh
git grep -nE "served: true|productBindings: \[\], hierarchy|hierarchy: [a-zA-Z]+, productBindings: \[\]" -- backend shared frontend   # no output
pnpm check
```

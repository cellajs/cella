---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: HierarchyOverrides, PermissionCheckOptions, configurePolicyMatrix, checksUnderBindings, inRoleRank, deepOverrides, wideOverrides, configureDeepPolicies, deepReadPolicies, deepItemPolicies
---
<!-- review:unreviewed -->

# The permission engine takes its rules as one value

Every check of the permission engine takes a `PermissionRules` value as its first argument, and the override arguments are gone. An app's test that called the engine through `shared/testing/policies`, built a matrix with `configurePolicyMatrix` or passed `{ hierarchy }` to `resolveHierarchy`, `configurePermissions` or `archiveCloses` follows the steps below. No decision changes.

## What & why

`getDecision`, `getDecisionsPerRow`, `getDecisionsForAccesses`, `readGrantsOf`, `channelReadGrantsOf` and `mayAssignRole` take `PermissionRules` (`hierarchy`, `policyMatrix`, `visitorViews`, `productBindings`, `accessScopes`) and the `Access` a route passes, and decide bound rows and access scopes themselves. `check-access.ts` passes `appRules`. `HierarchyOverrides`, `PermissionCheckOptions`, `configurePolicyMatrix`, `checksUnderBindings` and the engine exports of `shared/testing/policies` are gone. A test now calls the function production calls.

## Blast radius

Tests, and code that passes a hierarchy of its own. raak, tracy and projectcampus name the removed exports in template files only; projectcampus's `// fork:` edits in two tests conflict. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. projectcampus, `backend/src/modules/entities/helpers/send-eligibility.test.ts` and `shared/src/permissions/engine/check.perf.test.ts`: take upstream's file, which gives every role below the most privileged its cells.
2. Import the checks from `shared/permissions/engine/check` and `mayAssignRole` from `shared/permissions/engine/role-assignment`; neither `shared` nor `shared/testing/policies` exports them.
3. Pass the rules first and drop the options argument: `appRules` from `shared/permissions/check-access`, `{ ...appRules, policyMatrix }` to replace one member, `rulesOf(hierarchy, policyMatrix)` from `shared/testing/policies` for another hierarchy.
4. Pass the access a route passes: `{ actorId, bindings, scopes: null }` for a person, `{ visitor: true }` for a visitor. The answer's `can` holds the access scopes, so a `scopeAllows` call beside it goes.
5. `getDecision` and `getDecisionsForAccesses` take the host row of a bound row as their last argument, and `getDecisionsPerRow` a map of host rows by id.
6. `checksUnderBindings(productBindings).checkAccess` is `getDecision({ ...appRules, productBindings }, access, row, host)`, as `can-create-bound.test.ts` reads it.
7. `mayAssignRole(rules, access, { channel, role, action })` takes no `allows` callback: it asks the engine.
8. `configurePolicyMatrix(types, callback, { hierarchy })` is `configurePermissions(types, callback, hierarchy).policyMatrix`.
9. A matrix of random or partial cells is written as data, which no role rank check reads: `{ attachment: [policyEntry('organization', role, { read: 1 })] }`, with `policyEntry` from `shared/testing/policies`. `inRoleRank` is gone.
10. `resolveHierarchy({ hierarchy })` is `resolveHierarchy(hierarchy)`, and `configurePermissions` and `archiveCloses` take the hierarchy itself as their last argument.
11. `shared/testing/deep-fixture`: `configureDeepPolicies(callback, { hierarchy })` is `configureDeepPermissions(callback, hierarchy)` and `deepReadPolicies(read, { hierarchy }, type)` is `deepReadRules(read, hierarchy, type)`; both answer rules. `deepOverrides` is gone.
12. `shared/testing/wide-fixture`: `configureWidePermissions` answers rules, and `wideOverrides.hierarchy` is `wideHierarchy`.
13. `shared/testing/app-matrices`: a `MatrixFixture` is `{ name, rules }`.

## Verify

```sh
pnpm check
pnpm --filter shared exec vitest run src/permissions
pnpm test:registry
```

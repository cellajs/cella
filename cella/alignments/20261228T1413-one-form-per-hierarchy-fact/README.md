---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: entityIdColumnKeys, channelEntityTypes, productEntityTypes, idColumnKeys, elevatedRoles, hasAncestor, getKind, getChildren, orderedChannels
roots: backend, cdc, frontend/src, shared, yjs
---
<!-- review:unreviewed -->

# One form per hierarchy fact: read from `hierarchy`, declared without `.user()`

An app deletes the `.user()` line from `shared/config/hierarchy-config.ts`, reads entity types and kind guards from `hierarchy` (`allTypes`, `channelTypes`, `productTypes`, `isChannel`, `isProduct`), builds an id column key with `entityIdColumnKey(type)`, and replaces the removed members in the steps below. The codemod rewrites the config reads and the guards; `renames.json` carries six renamed names.

## What & why

`appConfig` no longer copies the type lists and id column keys, `shared` no longer exports bare `isChannel` and `isProduct`, and `createEntityHierarchy(roles)` starts at `.organization()`. On `hierarchy` a `get` member reads the declaration and a `resolve` member reads a row: `resolvePath` replaces two path members. Its SQL twins live in `backend/src/db/utils/`. Each fact had two or three spellings, and a test that replaced the hierarchy restated every copy.

## Blast radius

Every app: the `.user()` line and four keys in `shared/config/config.default.ts`; own code calling a removed or renamed member does not compile. No schema, API or cache change. Joining a channel also refreshes lists of products homed there through `nullableAncestors`. A row check reuses an actor's grants between calls.

## Run

The upgrade applies `renames.json` and commits the result on the upgrade branch with the trailer `Cella-Renames`. Then the codemod:

```sh
pnpm cella align run 20261228T1413-one-form-per-hierarchy-fact                                                   # report only
pnpm cella align run 20261228T1413-one-form-per-hierarchy-fact -- rewrite backend cdc frontend/src shared yjs   # apply
pnpm lint:fix                                                                                                   # sorts the imports
```

## Manual steps

1. Declaration: delete `.user()` in `shared/config/hierarchy-config.ts` and in each test or fixture that calls `createEntityHierarchy`. `user` stays the first entity type.
2. Config: delete `entityTypes`, `channelEntityTypes`, `productEntityTypes` and `entityIdColumnKeys` from `shared/config/config.default.ts` where the codemod left them; `shared/config/permissions-config.ts` imports `hierarchy` from `./hierarchy-config.ts`.
3. The lines the codemod prints as `by hand`: `Object.values(appConfig.entityIdColumnKeys)` becomes `hierarchy.allTypes.map((type) => entityIdColumnKey(type))`, and a file that declares its own `hierarchy` needs a look at which one each rewritten line reads.
4. A `vi.mock('shared')` that builds `appConfig` without spreading the real module keeps its restated keys: delete them, or return `{ ...actual, hierarchy }`.
5. Elevated roles: replace `hierarchy.elevatedRoles.has(`${channelType}:${role}`)` by `hierarchy.isElevated(channelType, role)`.
6. Kind: replace `hierarchy.getKind(type) === 'user'` by `type === 'user'`, and a test for a declared type by `hierarchy.allTypes.includes(type)`.
7. Children: replace `hierarchy.getChildren(type)` by `hierarchy.getOrderedDescendants(type)`, filtered on `hierarchy.getParent(child) === type` where only direct children count.
8. Ancestors: replace `hierarchy.hasAncestor(type, ancestor)` by `hierarchy.getOrderedAncestors(type).includes(ancestor)`, and `ancestor.idColumn` of a `resolveNonNullAncestors` result by `entityIdColumnKey(ancestor.type)`.
9. Paths: `hierarchy.resolvePath(type, row)` is a product row's ancestor path and a channel row's own path, which ends in its id. Code that called `computeProductPath` with a channel type now gets the channel's id as the last segment.
10. Channels below the organization: read `hierarchy.channelTypesBelowOrganization` where code filtered `'organization'` out of `channelTypes` or imported the list from `#/db/retention-batches`.
11. SQL: `channelPathSql(type)` comes from `#/db/utils/path-column` and `homeIdSql(type, alias)` from `#/db/utils/home-channel`, both no longer members of `hierarchy`. Delete the null check after `homeIdSql`: it throws for a type without an ancestor. In `#/db/utils/home-channel`, `homeChannelId` is `homeIdColumn`.
12. `resolveHierarchy(h)` returns the hierarchy itself: drop `.hierarchy` and the destructuring, and call `decidingChannels(hierarchy, type)` from `shared/src/permissions/engine/resolve-hierarchy.ts` where code called `orderedChannels(type)`.
13. Roles and types: read the registry from the `roles` export of `shared` where code read `hierarchy.roles`, and use `ChannelRoleOf`, `AncestorChannelType`, `HomeChannelType` and `NullableAncestorType` where code read `typeof hierarchy._roleMap`, `_parentMap` or `_nullableMap`.
14. Injected arguments: `publicationRowFilter` takes a hierarchy as its third argument where it took a list of product types, and `administersNothing` takes only the channel type and the role.

## Verify

```sh
pnpm check
```

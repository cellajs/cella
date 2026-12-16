---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: publishedRowsPredicate, ownDraftsPredicate, requestScope, requestScopeWhere, ScopeContext, checkAccessBatch, checkAccessFanout, archiveVeto, isArchivedFor, isJoinArchived, buildSubtreeCoverWhere, readsWholeSubtree, orgWide, mayGrantRole, checkRoleGrant, RoleGrant, useCanGrantRole, assertNotArchived, assertNoWriteBetween, assertPreconditionsChecked, assertTenantQuota, assertTenantPublicSharing, assertBlockFields, assertRoleGrant, assertManagesMember, assertReadsPeople, SubjectForPermission, buildSubjectFromEntity, buildSubject, buildPeopleSubject, AccessMembership, bindingOf, bindingColumnOf
roots: backend, frontend, shared
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, ca1928e2) -->

# The permission code takes the words of its comments

The permission functions and types an app calls have new names, and the codemod renames every use in app code. Run it before the other alignments of the same upgrade, which name the new names. It renames no property: four property renames and `readsWholeSubtree` are manual steps, and the compiler finds all but the fixtures of step 6.

## What & why

Comments and docs said "refuse", "reach" and "grant" while identifiers said `predicate`, `assert`, `subject` and three kinds of `scope`. The names now follow the prose:

- A grant is what a role gives: `Grant`, `readGrants`, `grantsWhere`. A scope is an access scope alone.
- An SQL condition ends in `Where`: `publishedWhere`, `requestOrganizationWhere`, `rowsBelowWhere`.
- A function that refuses is `require<What>`, a check at load `validate<What>`. None is `assert<What>`.
- A check is asked about a row to check: `RowToCheck`, `rowToCheck`, `rowToCheckFrom`, `peopleToCheck`.
- An `Access` holds bindings (`Binding`), and a role is assigned: `mayAssignRole`, `requireRoleAssignment`.
- A product binding's column is the host column: `productBindingOf`, `hostColumnOf`.

Files moved with their names, such as `draft-rows.ts`, `read-grants.ts`, `role-assignment.ts`, `row-to-check.ts` and `host-columns.ts`.

## Blast radius

Every app file that calls the permission helpers, about a hundred per app, and each test that builds an `Access` or a row to check by hand. Names only: no behavior, no `clientCacheVersion` bump, no lens, no database change.

## Run

Run it first, and again when an older alignment had you write an old name.

```sh
pnpm cella align run 20261208T1026-plain-names                                        # report only
pnpm cella align run 20261208T1026-plain-names -- rewrite backend frontend shared    # apply
```

## Manual steps

1. `readsWholeSubtree(access, type, channelType, channel)` becomes `readsWholeChannel(readGrants(access, type, idAt.organization), idAt)` with `const idAt = channelIdsAt(channelType, channel)`: `channelIdsAt` from `#/permissions/read-grants`, the other two from `shared`.
2. A module of the app's own whose file is named `role-grant`, `read-scope`, `request-scope`, `build-subject` or `binding-columns` keeps its name: revert the import path the codemod changed for it.
3. An `Access` built by hand names its `bindings`: `{ actorId, bindings: memberships, scopes: null }`. `ctx.var.memberships`, `included.membership` and the `membership` a check or `getValidChannel` answers keep their names.
4. A row to check holds the row's columns in `fields`: `toCheck.fields`, and `rowToCheckFrom(type, ids, { fields })`.
5. A role assignment names its `channel` (`{ channel: rowToCheck(type, channel), role, action }`), and a readers audience written out names its `row` (`{ kind: 'readers', row, action }`).
6. The compiler misses a fixture behind a cast and a `vi.mock` of `checkAccess`. Search the tests for `row:` beside `channelIds`, and for `memberships` beside `actorId`.

## Verify

```sh
pnpm check
pnpm test
```

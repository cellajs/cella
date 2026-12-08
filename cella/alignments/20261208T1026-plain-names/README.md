---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: publishedRowsPredicate, ownDraftsPredicate, requestScope, requestScopeWhere, ScopeContext, checkAccessBatch, checkAccessFanout, archiveVeto, isArchivedFor, isJoinArchived, buildSubtreeCoverWhere, readsWholeSubtree, orgWide, mayGrantRole, checkRoleGrant, RoleGrant, assertNotArchived, assertNoWriteBetween, assertPreconditionsChecked, assertTenantQuota, assertTenantPublicSharing, assertBlockFields, assertRoleGrant, assertManagesMember, assertReadsPeople
roots: backend, frontend, shared
---

# The permission code takes the words of its comments

The permission functions and types an app calls have new names, and the codemod renames every use in app code: a grant is what a role gives, a scope is an access scope alone, a function that returns an SQL condition ends in `Where`, and a function that refuses is `require<What>`. Run it before the other alignments of the same upgrade, which name the new names. `readsWholeSubtree` is the one name it leaves to a manual step.

## What & why

Comments and docs said "refuse", "reach" and "grant" while identifiers said `predicate`, `veto`, `fanout` and three kinds of `scope`. The names now follow the prose: `publishedWhere`, `requestOrganizationWhere`, `archiveCloses`, `checkAccessPerRow`, `checkAccessPerActor`, `mayAssignRole`, and `Grant` for what the engine resolves from a role. Files moved with their names: `draft-rows.ts`, `rows-below.ts`, `request-organization.ts`, `read-grants.ts`, `role-assignment.ts`, `archive-closes.ts`.

No function is named `assert<What>` any more. One that refuses a request is `require<What>`: `requireUnarchived`, `requireNoWriteBetween`, `requireTenantQuota`, `requireBlockFields` of an evolution contract. One that checks a declaration when the code loads is `validate<What>`: `validateGuardOrder`, `validateRoleOrder`.

## Blast radius

Every app file that calls the permission helpers, about a hundred per app. Names only: no behavior, no `clientCacheVersion` bump, no lens, no database change.

## Run

Run it first, and again when an older alignment had you write an old name.

```sh
pnpm cella align run 20261208T1026-plain-names                                        # report only
pnpm cella align run 20261208T1026-plain-names -- rewrite backend frontend shared    # apply
```

## Manual steps

1. `readsWholeSubtree(access, type, channelType, channel)` becomes `readsWholeChannel(readGrantsOf(access, type, idAt.organization ?? undefined), idAt)` with `const idAt = channelIdsAt(channelType, channel)`, all from `#/permissions/read-grants`.
2. A module of the app's own whose file is named `role-grant`, `read-scope` or `request-scope` keeps its name: revert the import path the codemod changed for it.

## Verify

```sh
pnpm check
```

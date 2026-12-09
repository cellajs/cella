---
breaking: true
clientCacheBump: false
caughtBy: compiler
---

# Memberships take no module columns at the insert

`registerMembershipColumns` and `MembershipColumnsResolver` go from
`backend/src/modules/memberships/operations/insert-memberships.ts`. A caller that knows a membership's own columns
passes them as `extraFields` of `insertMemberships`, typed `MembershipModuleColumns`. An app that derives them for
every insert does so in a `// fork:` edit of its copy of `insert-memberships.ts`.

## What & why

No template module registered a resolver, and one app bent it into a refusal that any caller with `extraFields`
skipped. A hook only an app fills grows the template per fork. The menu-parent rule of
`20261209T1258-menu-parent-membership-required` refuses that insert for every app.

## Blast radius

Backend, caught by the compiler: an import of `registerMembershipColumns` or `MembershipColumnsResolver` fails.
raak: `workspace-module.ts` and its copy of `insert-memberships.ts`, no change in behaviour. projectcampus: the files
`20261209T1258` already deletes. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. raak: move the resolver in `backend/src/modules/workspace/workspace-module.ts` into a function of the workspace module, typed `(ctx: DbContext, item: { userId, role, entity }) => Promise<MembershipModuleColumns | undefined>`, and drop the registration.
2. raak: in its copy of `insert-memberships.ts`, above `findMaxDisplayOrders`, add a `// fork:` loop that sets `extraFields` from that function on each item whose caller gave none; it stays below the parent check and above the order read, since the function may insert a workspace membership whose order this run continues from.
3. raak: take step 2 in the sitting of `20261208T0004-membership-module-columns`, which moves the filing out of `workspaceId`.
4. projectcampus: delete `require-course-members.ts` and `membershipColumns: requireCourseMembership` as `20261209T1258` step 3 says; nothing is left to register.

## Verify

```sh
git grep -nE "registerMembershipColumns|MembershipColumnsResolver|membershipColumns" -- backend   # no output
pnpm check
```

In raak, a person added to a project as a member lands in their workspace, which is created when they have none.

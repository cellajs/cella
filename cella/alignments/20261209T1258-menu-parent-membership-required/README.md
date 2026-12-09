---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: carryRole, membershipColumns, course_membership_required
---

# A nested channel requires its menu parent's membership

A membership in a channel that `menuStructure` nests under another no longer brings the parent's membership along:
`insertMemberships` refuses it with 403 `parent_membership_required` unless the person holds one in the parent its row
names. `carryRole` leaves `MenuStructureItem`, and the invite plan answers such an address `outside_parent`.

## What & why

`carryRole`, `resolveMenuParentRole`, `findMenuParent` and the menu half of `membershipsBroughtAlong`, now
`organizationMembershipBroughtAlong`, are gone, and `endBroughtAlongMemberships` ends only organization rows. A person
enters a nested channel through its parent: one rule at the insert covers an add, an accepted invitation, a creation,
a self-join and an LTI launch. `menuParentType` in `shared` names the parent type; `outcomeView` takes `{ held, channelType }`.

## Blast radius

An app whose menu nests a channel whose rows carry the parent's id column. raak: nothing, its project rows carry no
`workspaceId`. projectcampus: sections. The `InviteOutcome` enum grows, so `clientCacheVersion` rose. No database change.

The rule also holds the other way: a membership in the parent that ends, by an admin's removal, a leave or an LTI
roster sync, ends its holder's memberships nested under it in the same transaction (`deleteNestedMemberships`). A
projectcampus member who leaves a course now leaves its sections too; projectcampus has no removal logic of its own to drop.

## Run

No script: manual.

## Manual steps

1. Drop `carryRole` from each `menuStructure` entry in `shared/config/config.default.ts`.
2. Invite a person to the menu parent first, then to the nested channel; change any app flow or seed that adds a nested membership alone.
3. projectcampus: delete `backend/src/modules/course-section/operations/require-course-members.ts`, the `membershipColumns: requireCourseMembership` line in `course-section-module.ts`, `isCourseMember` and `findCourseMemberEmails` in `course-section-queries.ts`, and `course_membership_required` with its `.text` in `shared/locales/en/error.app.json`.
4. projectcampus: drop `requireCourseMemberAddresses` from `create-memberships.ts` if PR #141 has not; the plan now leaves those addresses out as `outside_parent` where the guard refused the request.
5. projectcampus: change `backend/tests/security/section-course-members-app.test.ts` to expect 403 `parent_membership_required` on the add and the accept, and `outside_parent` outcomes from the invite with no invitation stored; delete it if `menu-parent-membership.test.ts` from the template covers what it proves.
6. projectcampus: re-check the `courseSection` create cell in `permissions-config.ts`: a creator outside the course now gets 403 `parent_membership_required`.
7. An app's own `outcomeView(outcome, t, held)` call passes `{ held, channelType }`.

## Verify

```sh
git grep -nE "carryRole|requireCourseMembership|course_membership_required" -- shared backend frontend   # no output
pnpm check
```

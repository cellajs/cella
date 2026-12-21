---
breaking: true
clientCacheBump: true
caughtBy: nothing
grep: parent_membership_required, outside_parent, invite_state_outside_parent, menuParentType, menuNestedTypes, menuParentOf, deleteNestedMemberships
---
<!-- review:unreviewed -->

# A nested channel takes any member

A channel that `menuStructure` nests under another no longer requires a membership in that parent. An app that nests a channel type whose row names its parent, such as projectcampus's `courseSection` under `course`, decides where such a channel lists for a member outside the parent.

## What & why

`insertMemberships` no longer refuses with 403 `parent_membership_required`, an invite check answers no `outside_parent`, and leaving or losing the parent no longer ends the memberships nested under it. `menuParentType`, `menuNestedTypes`, `menuParentOf` and `deleteNestedMemberships` are gone. The rule read the menu, a display setting, to decide who may join. `buildMenu` now lists a nested row whose parent the member does not hold in the nested type's own section.

## Blast radius

Only a nested type whose channel row carries the parent's id column: projectcampus's `courseSection`. raak files a project under a workspace per member (`parentIdField` on the membership) and loses nothing. The invite check's response loses one outcome, covered by this PR's `clientCacheVersion` raise.

## Run

No script: manual.

## Manual steps

1. `shared/config/config.default.ts`: an app whose nested type has no section of its own adds one (`{ entityType: '<nested>', nestedType: null }`), or accepts that a member outside the parent finds the channel by link and search alone.
2. An app that needs the old rule writes it as `onMutation` handlers of the membership events ([membership-events](../20261221T1151-membership-events/README.md)): template code no longer checks it.
3. Own code or tests that name `parent_membership_required`, `outside_parent` or the removed helpers drop them. Own locale files drop `invite_state_outside_parent` and `parent_membership_required`.

## Verify

```sh
pnpm check
```

Then by hand: invite an address to a nested channel without a membership in its parent, accept, and find the channel in the menu section of its own type.

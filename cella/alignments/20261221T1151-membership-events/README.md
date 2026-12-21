---
breaking: false
clientCacheBump: false
---
<!-- review:unreviewed -->

# Membership and invitation writes dispatch on the mutation bus

An app that limits who may join a channel, such as projectcampus's section that takes only members of its course, writes
the rule as `onMutation` handlers of `membership.created`, `membership.deleted` and `invitation.created` in its own
module. An app without such a rule changes nothing.

## What & why

`insertMemberships` dispatches `membership.created` with every row it inserted. A removal, a leave and an ended LTI
membership dispatch `membership.deleted`, and an invite dispatches `invitation.created`. Each handler runs inside the
write's transaction with a `DbContext`, and one that throws refuses the write. Since the menu parent rule went, a rule
between a channel and the one above it had no place outside a `// fork:` edit of the membership operations.

## Blast radius

No app has to change. `insertMembershipRows`, `deleteMembershipsByIds`, `deleteMyMembership` and `insertInvitations`
return whole rows, and `deleteLoneOrganizationMembership` returns the row it deleted, not a boolean. No database, wire or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Optional: register `onMutation('membership.created', handler)` in the module of the channel the rule is about, and throw an `AppError` for a row it refuses. A row carries its channel's ancestor ids.
2. Optional: end the memberships that depend on one that ended in a `membership.deleted` handler.
3. Optional: refuse an invitation in an `invitation.created` handler. A throw there fails the whole invite call, before any email.
4. A change of role, and a membership that ends with its channel, its user or its tenant, dispatch no event.

## Verify

```sh
pnpm check
pnpm --filter backend exec vitest run tests/membership-events
```

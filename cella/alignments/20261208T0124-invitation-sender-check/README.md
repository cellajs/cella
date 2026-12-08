---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: invitationsTable, bindInvitations, stampInvitationsMailed, createInvitation, lastMail, retention_anchor.last_mail
generate: true
---

# An invitation is checked again when accepted

An accept asks the invite's question again of the invitation's sender (`mayInvite` in
`backend/src/permissions/role-grant.ts`): `updatedBy`, the last manager who mailed, raised or released it, or
`createdBy` before any write. When the sender may no longer send it, the accept answers 404 and deletes it. Run
`pnpm generate`, and add `data.sql` in a custom migration so an invitation bound before the upgrade keeps its sender.

## What & why

A demoted or removed manager's invitation stayed acceptable, and the resend from its link kept it alive past
`invitationDays`. `handleMembershipInvitationOp` now judges the sender by their stored memberships and account-level
system power (`findSystemPowerHolders`). A bind and the resend from the link leave `updatedBy` alone. The sweep ages a
pending invitation from `status_changed_at`, and `deleteMembershipsByIds` deletes a removed member's open invitations
in that channel and below. The retention anchor `lastMail` is gone.

## Blast radius

Every app. An invitation bound to its invitee before the upgrade names the invitee as its sender and lapses at its
accept until `data.sql` runs. An app test that accepts an invitation whose `createdBy` may not invite there now gets
404. No lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: the side-effects migration's sweep of pending invitations reads `status_changed_at`.
2. Run `pnpm generate --custom --name invitation-sender` and put the statement of `data.sql` in that migration.
3. In app tests that accept an invitation, give it a sender who may invite at its role: `createInvitation` without `createdBy` makes an organization admin for it.
4. An app write to `invitationsTable` by the invitee, such as a bind, leaves `updatedBy` alone.
5. Remove `lastMail` from the app's own `RetentionAnchor` uses and `retention_anchor.last_mail` from its locale files.

## Verify

```sh
pnpm generate
pnpm check
```

Invite an address at the top role as admin A, let admin B demote A, and accept as the invitee: 404, no membership,
and the invitation row is gone. An invitation B sent is accepted. After the migration,
`SELECT count(*) FROM invitations WHERE status <> 'declined' AND updated_by = user_id` returns 0.

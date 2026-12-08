---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: invitationsTable, bindInvitations, stampInvitationsMailed, raiseInvitations, mailHeldInvitations, releaseHeldInvitations, createInvitation, lastMail, retention_anchor.last_mail
generate: true
---

# An invitation is checked again when accepted

An accept asks the invite's question again of the invitation's sender (`mayInvite` in
`backend/src/permissions/role-grant.ts`): `updatedBy`, the last manager who resent it or invited its address again,
or `createdBy` before either. When the sender may no longer send it, the accept answers 404 and deletes it. Run
`pnpm generate`, and add `data.sql` in a custom migration so an invitation bound before the upgrade keeps its sender.

## What & why

A demoted or removed manager's invitation stayed acceptable, and the resend from its link kept it alive past
`invitationDays`. `handleMembershipInvitationOp` now judges the sender by their stored memberships and account-level
system power (`findSystemPowerHolders`). A bind, the resend from the link and a publish's release leave `updatedBy`
and `updatedAt` alone. An invite that names an invited address again gives its invitation that invite's role and
status, checked as a fresh invite of it, and makes the inviter its sender: a demoted admin's invitation no longer comes
back at its old role. The invitee's list of invitations and the resend from its link delete a lapsed invitation as
the accept does. The sweep ages a pending invitation from `status_changed_at`, and `deleteMembershipsByIds` deletes a
removed member's open invitations in that channel and below. The retention anchor `lastMail` is gone.

## Blast radius

Every app. An invitation bound to its invitee before the upgrade names the invitee as its sender and lapses at its
accept until `data.sql` runs. An app test that accepts, lists or resends from its link an invitation whose
`createdBy` may not invite there now finds it gone. An invite of an invited address at a lower role now lowers the
invitation, and one that loses a race with its accept answers 409 `write_conflict`. No lens or `clientCacheVersion`
change.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: the side-effects migration's sweep of pending invitations reads `status_changed_at`.
2. Run `pnpm generate --custom --name invitation-sender` and put the statement of `data.sql` in that migration.
3. In app tests that accept an invitation, give it a sender who may invite at its role: `createInvitation` without `createdBy` makes an organization admin for it.
4. An app write to `invitationsTable` by the invitee or by a publish, such as a bind or a release, leaves `updatedBy` and `updatedAt` alone.
5. Drop `by` from app calls of `mailHeldInvitations` and `releaseHeldInvitations`. An app call of `raiseInvitations` becomes `reissueInvitations`, which takes the `status` a fresh invite at its role would get.
6. Remove `lastMail` from the app's own `RetentionAnchor` uses and `retention_anchor.last_mail` from its locale files.

## Verify

```sh
pnpm generate
pnpm check
```

Invite an address at the top role as admin A, let admin B demote A, and accept as the invitee: 404, no membership,
and the invitation row is gone. An invitation B sent is accepted. When B invites the address of A's lapsed invitation
again at the least role, its accept gives the least role. After the migration,
`SELECT count(*) FROM invitations WHERE status <> 'declined' AND updated_by = user_id` returns 0.

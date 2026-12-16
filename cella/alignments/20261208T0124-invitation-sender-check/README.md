---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: invitationsTable, bindInvitations, stampInvitationsMailed, raiseInvitations, mailHeldInvitations, releaseHeldInvitations, createInvitation, lastMail, retention_anchor.last_mail
generate: true
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 977e18d9) -->

# An invitation is checked again when accepted

An accept asks the invite's question again of the invitation's sender (`mayInvite` in
`backend/src/permissions/role-assignment.ts`): `updatedBy`, the last manager who resent it or invited its address again,
or `createdBy` before either. When the sender may no longer send it, the accept answers 404 and deletes it. Run
`pnpm generate`, and add `data.sql` in a custom migration so an invitation bound before the upgrade keeps its sender.

## What & why

A demoted or removed manager's invitation stayed acceptable, and the resend from its link kept it alive past
`invitationDays`. `handleMembershipInvitationOp` now judges the sender by their stored memberships and account-level
system power (`findSystemPowerHolders`). A bind, the resend from the link and a publish's release leave `updatedBy`
and `updatedAt` alone. An invite that names an invited address again gives its invitation that invite's role and
status, checked as a fresh invite of it, and makes the inviter its sender: a demoted admin's invitation no longer comes
back at its old role. The invitee's list of invitations and the resend from its link delete a lapsed invitation as
the accept does. `deleteMembershipsByIds` deletes a removed member's open invitations in that channel and below. The
retention anchor `lastMail` is gone.

The sweep ages a pending invitation from `greatest(status_changed_at, updated_at)`: the later of its release, or its
creation, and its sender's last send. A manager's resend or invite of its address extends it; the resend from its
link does not. Its first run after the upgrade deletes every pending invitation that neither went pending nor had
`updated_at` moved within `invitationDays`. Before the upgrade a bind and the resend from the link moved `updated_at`
too: such a write within the period keeps an invitation for one more period.

## Blast radius

Every app. An invitation bound to its invitee before the upgrade names the invitee as its sender and lapses at its
accept until `data.sql` runs. An app test that accepts, lists or resends from its link an invitation whose
`createdBy` may not invite there now finds it gone. An invite of an invited address at a lower role now lowers the
invitation, and one that loses a race with its accept answers 409 `write_conflict`. No lens or `clientCacheVersion`
change.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: the side-effects migration's sweep of pending invitations reads `status_changed_at` and `updated_at`.
2. Run `pnpm generate --custom --name invitation-sender` and put the statement of `data.sql` in that migration. Where a second manager resent an invitation before a bind overwrote `updated_by`, it names the creator: such an invitation is judged on its creator, and a manager resends it if the creator lost standing.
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

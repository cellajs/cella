---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: inviteUsers, countSystemInvitations, systemInviteEmail, system_invite, invite_users.text, invite_join_system.text, success.users_invited, invite_summary_new, useInviteSubmit, invite-submit
generate: true
---
<!-- review:unreviewed -->

# Waitlist approval replaces the system invite

The system invite is gone: the `~invite` and `~count-invitations` system routes, `systemInviteEmail`, the Users table's
invite action and `openInviteDialog` without a channel. A system admin approves waitlist submissions instead
(`approveSubmissions`), and the approved address signs up and creates its own organization, or the admin invites it to
one of their organizations. Every invitation link now belongs to a membership invitation (`tokens_invitation_check`).

## What & why

Every app works in tenants, so an account outside any organization had little use. `submissions.approved_at` and
`approved_by` record an approval, which `maySignUp` reads where it read a system invitation token. The approval email
(`waitlistApprovedEmail`) links to the sign-in page and holds no token. Approved waitlist entries age out
`submissionDays` after the approval.

## Blast radius

Apps with an invite-only sign-up that invited people from the Users table, and apps that render the invite dialog
without a channel. Bumps `clientCacheVersion`; adds two columns and a check constraint, and deletes system invitation
links.

## Run

No script: manual.

## Manual steps

1. Before the upgrade reaches production, list the addresses that hold an unexpired system invitation (`SELECT email FROM tokens WHERE kind = 'invitation' AND invitation_id IS NULL AND redeemed_at IS NULL`): the migration deletes their links, so approve or invite them again afterwards.
2. Run `pnpm generate` and put the statement of `data.sql` in the generated migration before the `tokens_invitation_check` constraint.
3. Pass a channel to every app call of `openInviteDialog` (with its `containerRef`) and `InviteUsers`, and drop app uses of `pendingSystemInvitesQueryOptions`.
4. `useInviteSubmit` is gone and `invite-submit.tsx` is now `invite-form.ts`: an app that sends an invite calls `useInviteMemberMutation` with `{ body, channel, shownOut }`, which builds the path and query from the channel. A redeemed link no longer carries `invitationId`: read its `invitation`.
5. Remove the app's translations of `email.system_invite.*`, `invite_users.text`, `invite_join_system.text`, `success.users_invited` and `invite_summary_new`, and translate `email.waitlist_approved.*`, `approve_waitlist*` and `success.approve_waitlist`.
6. If the app sets its own `clientCacheVersion`, raise it by one.

## Verify

```sh
pnpm generate
pnpm sdk
pnpm check
```

---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: inviteUsers, countSystemInvitations, systemInviteEmail, system_invite, invite_users.text, invite_join_system.text, success.users_invited, invite_summary_new, useInviteSubmit, modules/user/invite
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

The invite form, now only a membership's, moves from `frontend/src/modules/user/invite/` to
`frontend/src/modules/memberships/invite/`, with its test and story. `invite-submit.tsx` is `invite-form.ts`. No other
file or export is renamed.

## Blast radius

Apps with an invite-only sign-up that invited people from the Users table, apps that render the invite dialog
without a channel, and apps that import the invite form's files. Bumps `clientCacheVersion`; adds two columns and a check constraint, and deletes system invitation
links.

## Run

No script: manual.

## Manual steps

1. Before the upgrade reaches production, list the addresses that hold an unexpired system invitation (`SELECT email FROM tokens WHERE kind = 'invitation' AND invitation_id IS NULL AND redeemed_at IS NULL`): the migration deletes their links, so approve or invite them again afterwards.
2. Run `pnpm generate` and put the statement of `data.sql` in the generated migration before the `tokens_invitation_check` constraint.
3. Re-point the app's own imports of the invite form, and any `vi.mock` path, which the compiler does not check:

```sh
git grep -lE "modules/user/invite/" -- frontend/src | xargs perl -pi -e 's{~/modules/user/invite/invite-submit(?=["\x27])}{~/modules/memberships/invite/invite-form}g; s{~/modules/user/invite/}{~/modules/memberships/invite/}g'
```

4. Pass a channel to every app call of `openInviteDialog` (with its `containerRef`) and `InviteUsers`, and drop app uses of `pendingSystemInvitesQueryOptions`.
5. `useInviteSubmit` is gone: an app that sends an invite calls `useInviteMemberMutation` with `{ body, channel, shownOut }`, which builds the path and query from the channel. A redeemed link no longer carries `invitationId`: read its `invitation`.
6. Remove the app's translations of `email.system_invite.*`, `invite_users.text`, `invite_join_system.text`, `success.users_invited` and `invite_summary_new`, and translate `email.waitlist_approved.*`, `approve_waitlist*` and `success.approve_waitlist`.
7. If the app sets its own `clientCacheVersion`, raise it by one.

## Verify

```sh
! git grep -nE "modules/user/invite/" -- frontend/src
pnpm generate
pnpm sdk
pnpm check
```

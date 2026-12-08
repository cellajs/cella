---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: listInvitations, channelInvitationsQueryOptions, ChannelInvitationsList, ChannelInvitationsCount, pending
---

# A channel's invitations list only to whoever may update it

`listInvitations` answers 403 to a caller who reads the channel's people but may not update the channel, and a
channel's `included.counts.membership.pending` goes only to a caller who may update it too. An app view or test that
lists a channel's invitations, or shows its pending count, to a plain member stops getting them: gate it behind
`useCan()('update', channel.entityType, channel)`, as the members table does.

## What & why

`listInvitationsOp` checked `read` on the channel and the read of its people, so every member who saw the people saw
each invited address. It now checks `update`, as inviting, resending and withdrawing do; an archived channel still
lists. `countsAsSeenBy` leaves out `pending` for a caller who may not update, so `membershipCountSchema.pending` is
optional on the wire.

## Blast radius

Apps that list invitations or show the pending count outside the members table's update gate, and app tests that list
invitations as a member. No lens or database change; the `clientCacheVersion` bump of this release covers the
optional field.

## Run

No script: manual.

## Manual steps

1. Find each app call of `listInvitations` or `channelInvitationsQueryOptions` and each read of `counts.membership.pending`; render them only where `useCan()` allows `update` on the channel.
2. Read `pending` as optional in app types that copied `{ pending: number }`.
3. In app tests, list invitations as a member who may update the channel.

## Verify

```sh
pnpm check
```

As a member whose role reads people but may not update the organization, `GET /tenants/<tenant>/organizations/<org>/invitations?channelId=<org>&channelType=organization`
answers 403, and `GET /tenants/<tenant>/organizations/<org>?include=counts` has no `pending` in
`included.counts.membership`. The members page of that member makes no request to `/invitations`.

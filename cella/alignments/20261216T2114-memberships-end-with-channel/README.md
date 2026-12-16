---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: memberships-listeners, end-brought-along-memberships, endBroughtAlongMemberships
---
<!-- review:unreviewed -->

# A channel's delete ends the memberships it brought along in its own commit

The memberships module ends brought-along organization memberships in a handler of `<channel>.deleted`. An operation that deletes a channel of your own has to dispatch that event, or those memberships stay.

## What & why

The API ended these memberships once CDC told it of the committed delete. While CDC was down or had discarded the transaction, a person kept an organization membership they should have lost. A removal, a leave and a channel's delete now end them in their own transaction. `memberships-listeners.ts` and `operations/end-brought-along-memberships.ts` are gone, and `endBroughtAlongMemberships` sits in `memberships-queries.ts`.

## Blast radius

Apps with an operation of their own that deletes a channel below the organization. No wire, database or cache shape changed.

## Run

No script: manual.

## Manual steps

1. In every operation that deletes rows of a channel table below the organization, call `dispatchMutation(txCtx, '<channel>.deleted', { before: deleted })` inside its transaction, with the whole rows its `returning()` gives.
2. Dispatch nothing for a channel that goes by cascade: its deleted parent's event covers the organization.
3. Replace an import of either removed file with `endBroughtAlongMemberships` from `#/modules/memberships/memberships-queries`, called in the transaction that ends the membership.

## Verify

```sh
grep -rnE "memberships-listeners|operations/end-brought-along" backend/src backend/tests   # 0
pnpm check
```

By hand: invite a person to a channel that is their only way into the organization, stop the CDC service and delete the channel. `SELECT count(*) FROM memberships` for that person and organization answers 0.

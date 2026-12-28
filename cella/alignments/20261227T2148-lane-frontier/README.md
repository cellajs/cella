---
breaking: true
clientCacheBump: true
caughtBy: nothing
grep: isOpaqueLane, noteOpaqueLane, forgetOpaqueLanes, laneStatus, frontierKeySql
generate: true
---
<!-- review:unreviewed -->

# Every reader of a lane gets the frontier, and a list wider than its range fetch sets its own stale time

Catchup returns the frontier for every lane the caller holds a read grant on and leaves out every other lane: the lane `status`, `laneStatus`, `isOpaqueLane` and the propagation hint's `untilSeq` are gone. An app checks two things in its own product modules: a range fetch returns every changed row the caller can read, and a list that shows rows its range fetch does not return sets its own `staleTime`.

## What & why

A caller who reads only part of an organization got no frontier and refetched every list of a lane at each reconnect. Now that caller range-fetches from the cursor. A range fetch that succeeds counts as complete: the check for a row at `untilSeq` is gone. CDC records the `seq` of a lane's last move under the counter key `e:m:<type>`, catchup returns it as `lastMoveSeq`, and a client that has not stored it refetches the lane once.

Two smaller changes come with it. A range fetch leaves out a row that a write of the same tab stored while the fetch ran: the older copy in the range no longer replaces the saved edit. The config check that rejected a row condition (`read: 'own'`) on a seen-tracked type is gone with `shared/src/config-builder/config-validation.ts`: the server counts unseen rows with the caller's read rule.

## Blast radius

Every app with product rows below the organization, or with a row condition on a product read. Bumps `clientCacheVersion` to 95. `pnpm generate` rewrites `backend/drizzle/side-effects.sql` alone: `apply_flush_deltas` handles `e:m:` keys like frontier keys. It writes no migration folder. Deploy the API and CDC before the frontend.

## Run

No script: manual.

## Manual steps

1. Not caught by the compiler. Run `pnpm generate`, with no hints, and commit `backend/drizzle/side-effects.sql`: `apply_flush_deltas` now adds the reserved range base to `e:m:` keys too.
2. In each app product list operation, check the range fetch (`afterSeq`, `untilSeq` and `maxPageSize` alone): it returns every changed row the caller can read, tombstones included, and applies no default filter.
3. Give each list that shows rows its range fetch does not return a `staleTime` of its own, as raak's `tasksDraftsOptions` has: sync never refreshes those rows, and the refetch at each reconnect that covered them is gone.
   - projectcampus: `itemsByMilestoneOptions` and the comment thread of a peer submission, which show rows by a rule wider than the grants.
   - edumaterials: the caller's own drafts in the material list.
4. An operation that moves a row to another channel needs no change: CDC records the move from the row's ancestor columns.
5. A release that narrows a role's read permission bumps `clientCacheVersion`: memberships do not change, so no client learns of it.

## Verify

```sh
pnpm generate
pnpm check
```

By hand, with two users of whom one is a member of a single channel below the organization:

- Edit a row in another channel while the member is offline. On reconnect the member's browser sends one range fetch for the lane and no list fetch.
- Move a row out of the member's channel while the member is offline. On reconnect the lane's lists refetch once and the row is gone.

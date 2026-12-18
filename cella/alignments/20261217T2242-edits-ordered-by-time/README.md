---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: "replayed, isReplayed, offline_edits_replaced, createServerStxWithTimestamps, isBeyondClockSkew"
---
<!-- review:unreviewed -->

# Every edit is ordered by when it was made

`stx.replayed` is gone. An edit carries the time it was made, corrected by the server's clock, and loses to a later edit of the field, online or offline.

## What & why

The flag gave the server two rules: an offline edit was ordered by its time, an online one by arrival. An online edit sent again after a lost answer then overwrote an edit made in between. The client now reads the server's time from the `Date` header of each answer, and one rule holds for all.

A scalar field without an HLC timestamp, or with one in the future, counts as edited on arrival. The update schema no longer asks for one. An MCP tool and an API client may leave it out.

A description the Yjs relay stores counts as edited when the last of its typing arrived, which the relay sends as `editedAt`.

## Blast radius

Apps that read `stx.replayed`, such as an update that asks for the full response only on a replay. Any update can now lose a field to a later edit, and a row's queued edits fold into one request online too: the answer must always hold the stored values. The toast `c:offline_edits_replaced.text` is now `c:edits_replaced.text`. A stored `replayed` in a row's `stx` does no harm.

## Run

```sh
pnpm cella i18n rename c:offline_edits_replaced.text c:edits_replaced.text
```

Only for an app that uses or overrides the key.

## Manual steps

1. Remove each read of `stx.replayed`. Where it chose a full response, always ask for the full response, or merge the stored value of every field the update sent.
2. Replace `createServerStxWithTimestamps(ops)` with `createServerStx()`, and `isBeyondClockSkew(hlc)` with `isAheadOfClock(hlc, maxClockSkewMs)`.
3. A script or API client of your own that writes a made-up HLC timestamp sends `fieldTimestamps: {}`.
4. A test of your own that calls `materializeDescriptionOp` passes `editedAt: new Date().toISOString()`.
5. Deploy the API and the Yjs relay together. Until both run the new version, the API refuses the relay's writes and the relay keeps the typing in its log.
6. A bench scenario of your own in which several users edit one row counts an edit as written with `editStored(res, mutationId)` from `bench/sync/product.ts`, not on a 200. An edit made before the row's last one answers 200 and writes nothing, and the CDC check then fails under load.

## Verify

```sh
grep -rnE "replayed: true|\.replayed\b|isReplayed" frontend/src backend/src   # no hit that reads an stx
pnpm check
```

Edit one field in two browsers within a few seconds, the first one offline: once it is back online, both show the second edit and the first browser toasts.

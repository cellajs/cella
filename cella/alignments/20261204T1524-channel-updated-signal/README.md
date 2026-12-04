---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: channel.archived, handleChannelArchived, invalidateChannelList
---

# A channel row's update is the versioned signal `channel.updated`

The signal `channel.archived` is gone: an app that sends it or handles it moves to `channel.updated`, which CDC sends
for every update of a channel row, an archive included. `invalidateChannelList` takes a channel type and no `null`:
a caller that passed `null` calls `markChannelDetailsStale`.

## What & why

Another person's update of a channel row reached no open client, and a client that was away during an archive never
heard of it. CDC now moves the versioned `channel.updated` for each updated channel row, the organization included,
whose activity names itself in `organizationId`. `handleChannelUpdated` refreshes the channel lists and the details at
and inside the named channel.

## Blast radius

Apps that send or handle `channel.archived`, or call `invalidateChannelList(null)`: the typecheck names each site. An
app whose job or ingest path writes a channel row sends a signal per write. No migration, lens or `clientCacheVersion`
change.

## Run

No script: manual.

## Manual steps

1. Replace a handler of `channel.archived` with one of `channel.updated`, or drop it when `handleChannelUpdated` refreshes what it refreshed.
2. Remove a `sendSignal('channel.archived', ...)` of the app's own: the row's update sends the signal.
3. Replace `invalidateChannelList(null)` with `markChannelDetailsStale()`.
4. Where app code reads activity rows by `organization_id`, expect an organization's own changes among them from now on; older rows keep it null.

## Verify

```sh
pnpm check
```

With two signed-in users on a channel list, rename a channel as one: the other's list shows it without a reload.

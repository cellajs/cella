---
breaking: false
clientCacheBump: false
grep: writeChannelUpdate, toCreatedChannelResponses, channelCreateOptions, updateOrganization, publishOrganization
---
<!-- review:unreviewed -->

# A channel's update, its create answer and its place in cached lists are shared

`writeChannelUpdate` writes a channel row's changed fields and dispatches `<type>.updated`. `toCreatedChannelResponses` shapes the answer of a channel create. `channelCreateOptions` puts a created channel only into the cached lists whose filters hold it. A channel module of the app's own can call the first two and drop its copy of the third.

## What & why

Each channel module wrote the update by hand: filter the unchanged fields, answer the stored row, update, 404, dispatch. A copy without the dispatch runs no `<type>.updated` handler, and nothing fails. The organization now calls `writeChannelUpdate` for its update and its publish, and `toCreatedChannelResponses` for its create answer. On the client, a created channel showed in every cached list of its type, another parent's and another member's included.

## Blast radius

Nothing breaks. The `updateOrganization` and `publishOrganization` queries are gone from `organization-queries.ts`. An app's own list write after a channel create now repeats what `channelCreateOptions` does.

## Run

No script: manual.

## Manual steps

1. In each channel update operation, after `getValidChannel(..., { forUpdate: true })` and the module's own checks, call `writeChannelUpdate(txCtx, '<type>', entity, values)` with the unfiltered values. Remove the no-op branch, the `update<Name>` query, the 404 and the `dispatchMutation`.
2. In each publish operation, keep the `publishedAt !== null` return, then call `writeChannelUpdate(txCtx, '<type>', entity, { publishedAt: getIsoDate() })`.
3. Read `written` where the operation invalidates a cache or logs after the write.
4. In each channel create operation, answer with `toCreatedChannelResponses(ctx, '<type>', rows, memberships)`, with the memberships `insertMemberships` returned.
5. In the frontend, remove a helper that decides which lists take a created channel, and the `onSuccess` that calls it: `channelCreateOptions` checks the list's channel id filters, `memberUserId`, `role` and `q`.

## Verify

```sh
grep -rn "\.updated'" backend/src/modules --include=*.ts | grep dispatchMutation   # only writes that are no single-row channel update
pnpm check
```

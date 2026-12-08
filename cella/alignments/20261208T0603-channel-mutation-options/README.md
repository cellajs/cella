---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: useOrganizationDeleteMutation, DeleteOrganizations
---

# A channel's create, update and delete come from `entities/channel-mutations`

`useOrganizationDeleteMutation` and `DeleteOrganizations` are gone: a delete dialog is `DeleteChannels` with a `send`
function, for an organization `deleteOrganizations`. A channel module of the app's own that copied the organization's
mutations can build them from `channelCreateOptions`, `channelUpdateOptions` and `channelJoinOptions`.

## What & why

Each channel module copied the organization's create, update and delete mutations and its delete dialog.
`frontend/src/modules/entities/channel-mutations.ts` now holds the options, `delete-channels.tsx` the dialog with its
mutation, and `use-reads-product.ts` whether the viewer reads a channel's products. An update no longer reads every
detail of the type again: its answer replaces the row in the lists and in its own detail.

## Blast radius

Frontend only. The compiler names an import of `useOrganizationDeleteMutation` or `DeleteOrganizations`. A channel
module of the app's own works unchanged. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `<DeleteOrganizations tenantId organizations />` becomes `<DeleteChannels channels send={deleteOrganizations} resource="c:organization" />`.
2. A channel module of the app's own builds its create and update from `channelCreateOptions` and `channelUpdateOptions`.
3. That module exports a send function for its batch delete and passes it to `DeleteChannels`.
4. A join by the viewer's own hand takes `channelJoinOptions`.
5. An update that relied on the read of the type's other details invalidates them itself.

## Verify

```sh
pnpm check
```

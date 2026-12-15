<!-- review:unreviewed -->
# Query

This folder holds the client's server state: query keys, list reads and the rows written into cached lists, the writes that wait offline and replay, and the client half of the sync engine, which keeps cached rows fresh from the change stream. [React Client](../../../cella/docs/CLIENT.md) gives the state model, the startup sequence and the persistence boundaries.

A module's query files (`query.ts`, `query-*.ts`, `*-query.ts`) import from `lists/` and `writes/`, never from `sync/`, and Biome refuses an import that breaks this.

## lists/

Reading lists and details, and writing rows into the lists and details the cache holds.

- `cache-mutations.ts`: cache writes that keep a query's refetch mark, and list changes applied to every cached list.
- `channel-enrichment.ts`: adds the organization's slug to cached rows of the channels below it as they enter the cache.
- `create-query-keys.ts`: the query keys of an entity type and its list filters.
- `embedding-hosts.ts`: patches the host rows that embed a changed product, or marks their lists for a refetch.
- `entity-query-registry.ts`: each entity type's query keys and range fetch, as its module registers them.
- `fetch-all-pages.ts`: fetches every page of a list that sync keeps fresh.
- `find-in-list-cache.ts`: finds a cached row in the detail cache or the lists, to seed a detail read.
- `infinite-query-options.ts`: the token paging of an infinite list query.
- `list-data.ts`: the rows of a list page or a paged list, and maps them page by page.
- `org-tenant-ids.ts`: the organization and tenant of the route and of a query.
- `preserve-included.ts`: keeps a detail's cached `included` fields when a read omits them.
- `read-whole-list.ts`: reads every row of a list for an export, again where a page lost its place.
- `resolve-channel-by-slug.ts`: finds a channel by its slug, in the cache first.
- `rewrite-url-to-slug.ts`: replaces the ids in a route's address with slugs.
- `sync-stale-state.ts`: how long a synced list counts as fresh, from the health of live delivery.
- `synced-list-options.ts`: the options of a list that sync keeps fresh, read against the cursor of its home.
- `types.ts`: the row shapes written into lists, a row base and a row of an organization.
- `use-channel-list-queries.ts`: runs the list queries of every channel type.
- `use-infinite-rows.ts`: the rows and paging state of a list that a table or grid pages through.
- `use-list-query-total.ts`: reads the total of a list.
- `write-rows.ts`: writes rows into every cached list and detail that shows them, at their canonical home.

## writes/

Mutations: the stx each edit carries, the queue of writes that wait offline, their replay, and the steps a product's create, update and delete compose.

- `answered-row.ts`: merges the answered row into the row an update wrote ahead of it.
- `array-delta.ts`: the items an edit adds to and removes from an array field.
- `batched-update.ts`: sends the queued updates of one entity type as one batch request.
- `create-optimistic.ts`: the row a create shows before the server answers.
- `mutation-queue.ts`: which mutations are queued or unsent, the rows they hold, the removal of queued updates before a delete, and the refetch once the last of a key settles.
- `mutation-retry.ts`: when a failed mutation tries again.
- `mutation-variables.ts`: the stored shapes of create, update and delete variables, and their versions.
- `prepared-mutation.ts`: a mutation whose variables are built as the edit is made.
- `product-create.ts`: the cache steps of a product's create and its rollback.
- `product-delete.ts`: the cache steps of a product's delete and its rollback.
- `product-update.ts`: the cache steps of a product's update and its rollback.
- `replaced-fields.ts`: tells the person when another writer replaced a field a replayed update sent.
- `resource-error.ts`: the toast of a product write that failed.
- `stx.ts`: the stx of a write: its mutation id, this tab's source id and a hybrid logical clock per changed field.

## sync/

The client half of the sync engine: the change stream, the catchup after a time away, and the fetches that patch cached rows.

- `background-fill.tsx`: fills the offline caches once the stream is live, the route's organization first.
- `cache-ops.ts`: removes, marks and patches the cached rows a change or a signal names.
- `catchup.ts`: brings each view up to date after the stream was away, and keeps the views it could not prove complete marked.
- `channel-deleted.ts`: clears the caches of a deleted channel.
- `fetch-prioritizer.ts`: queues, spreads and batches the range fetches that changes call for.
- `on-screen.ts`: whether a change's rows show on screen, which sets how soon they are fetched.
- `stream-changes.ts`: handles one change frame of the stream.
- `stream-manager.ts`: the stream connection, its status, its reconnects and the frames it passes on.
- `stream-signals.ts`: hands a signal frame to the module that declared it.
- `sync-events.ts`: the events modules hear for rows synced, removed or missed.
- `sync-store.ts`: this user's sync cursors, one per organization and product type.
- `tab-coordinator.tsx`: elects the leader tab that holds the one stream connection and relays its messages to the others.
- `tab-coordinator-store.ts`: whether this tab leads.

## Root

- `connectivity.ts`: whether the API is reachable.
- `idb-kv-storage.ts`: IndexedDB key-value storage for persisted stores.
- `local-user-db.ts`: the per-user database.
- `local-user-storage.ts`: the per-user stores and when they load and clear.
- `local-user-stores.app.ts`: an app's own per-user stores.
- `memory-query-provider.tsx`: the query provider that persists nothing.
- `on-error.ts`: the global error toast.
- `persisted-query-provider.tsx`: the query provider that restores and persists the cache.
- `persister.ts`: stores and restores the query cache in the per-user database.
- `query-client.ts`: the one query client and its defaults.
- `query-meta.ts`: the `meta` of every query and mutation.
- `stale-release.ts`: marks this release stale once a newer one runs in another tab.
- `types.ts`: a list page, a paged list and the list data that is either, and the channel list shapes modules share.

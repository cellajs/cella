<!-- review:reviewed -->
# Client (React)

This page explains how each browser tab holds server data in [TanStack Query](https://tanstack.com/query/latest) and persists it offline in a per-user [Dexie](https://dexie.org/) database.

### TL;DR

Every browser tab runs one query client. API requests populate it, live sync events patch it, listeners react to it, and a persister snapshots selected queries to a per-user IndexedDB database. Even file downloads start from what appears in the cache. **The query client is where all server data converges.**

## Bigger picture

The browser stores five kinds of state. Place new state in the matching layer (`localUserDb` is covered [below](#the-per-user-database)):

| State kind | Held by | Persisted in |
| --- | --- | --- |
| Shareable navigation and view state | TanStack Router | URL and browser history |
| **Server entities and resources** | TanStack Query | Selected queries in `localUserDb` |
| Signed-in client state | Zustand | `localUserDb` key/value entries |
| User hint and UI preferences | Zustand | `localStorage` (available before `localUserDb` opens) |
| App shell and static assets | Browser | Service-worker Cache Storage |

```text
         SDK requests           live changes (sync engine)
               │                        │
               ▼                        ▼
 ┌─────────────────────────────────────────────────────┐
 │         query client (one per browser tab)          │
 │                                                     │
 │  query cache                 mutation cache         │
 │  ├─ channel lists + details  ├─ optimistic writes   │
 │  ├─ canonical product lists  ├─ paused offline queue│
 │  ├─ filtered lists           └─ replay defaults     │
 │  └─ me + unseen counts                              │
 └──────┬──────────────────┬──────────────────┬────────┘
        │ listeners        │ persister        │ feeds
        ▼                  ▼                  ▼
   enrichment         localUserDb        download queue
   unseen deltas      (queries, meta)    + blob storage
   blob cleanup                          (blobs table)
```

## Inside the cache

The cache holds four kinds of server data:

- **Channel lists and details:** standard queries, refetched on membership and channel signals.
- **Canonical product lists:** one complete list per parent channel, patched live by sync and narrowed in components with `select()`.
- **Filtered product lists:** server-side search and sort results, invalidated when new rows arrive.
- **Session data:** `me`, memberships, invitations, and unseen counts.

Cached rows never carry embedded memberships or permissions; UI checks go through `useCan` reading `meKeys.memberships` ([Permissions](./PERMISSIONS.md#in-the-interface)). Each entity module registers its query keys and range fetch once in `query.ts`. Navigating away never aborts a synced list fetch because the fetch belongs to the cache, not the component.

## Listeners

Features that react to server data listen to cache or sync events, not separate stores:

- **Enrichment:** attaches `organizationSlug` for URLs onto cached nested channel rows.
- **Unseen counts:** sync events bump local badge counts, periodically replaced by exact server recounts.
- **Blob cleanup:** removes locally cached upload blobs once the uploaded row appears in the cache.

Signal handlers work the other way around: when a server signal arrives (such as a membership or inbox change), they invalidate the affected queries.

## Mutations

Mutations (defined in each entity module's `query.ts`) apply optimistic updates before the server responds, then reconcile with the saved row (or refetch on a 4xx error).

Synced writes (mutations that spread `syncWriteOptions`, see [Sync engine](./SYNC_ENGINE.md#selective-sync)) retry network failures indefinitely until the server responds. Because creates are idempotent by row ID, retrying after a dropped response recovers the committed row instead of rolling it back. Other writes are sent once: a write without a response may still run on the server, and a toast says so.

### Paused writes

Offline product mutations persist to IndexedDB per tab (including `stx`) and survive reloads or crashes; a new tab takes over any closed tab's queue (see the attachment module as reference). Because product create, update, and delete use fixed variable shapes, the queue automatically folds repeated edits to the same row, cancels deleted unsent creates, holds pending rows against remote overwrites until settled, refetches rows after a 4xx error, and replays edits/deletes after their create.

Creates and deletes are idempotent by row ID, and replayed updates resolve conflicts via [merge metadata](./SYNC_ENGINE.md#merge-metadata). Important replay exceptions:

- **Expired session (401):** stays queued for the same user's next sign-in.
- **Release mismatch (`update_required`):** stays queued until the tab updates to the new release ([A new release](#a-new-release)).
- **Variable schema changes:** breaking shapes must register an upgrade via `registerVariablesUpgrade`, which recognizes the old shape by its fields, or older queued mutations replay unchanged.

## Files and blobs

Attachment metadata lives in the query cache like any other product, while file bytes stay in `localUserDb`'s `blobs` table. The [Attachment module](../../frontend/src/modules/attachment/README.md) stores uploads locally first, downloads files within the offline-files limit, and resolves display URLs from local blobs first.

## The persister

The persister snapshots the query cache into `localUserDb` and restores it on startup across tabs and restarts:

- **Sync cursors:** Saved atomically with the queries they track; failed refetches keep cached data and restore as [invalidated](./SYNC_ENGINE.md#freshness).
- **Cache versioning:** Guarded by `appConfig.clientCacheVersion` (enforced in CI on breaking OpenAPI changes). Each cache version is stored under its own keys: a release deletes older caches, leaves a newer one alone and keeps every queued mutation.
- **Opt-out:** Mark any query with `meta: { persist: false }`.

## The per-user database

One Dexie database per signed-in user (`${appConfig.slug}:${userId}`) holds all durable per-user data:

| Table | Contents |
| --- | --- |
| `kv` | Per-user Zustand stores (seen state, navigation, unsaved values, app stores) |
| `queries` and `meta` | Persisted query entries, sync cursors, paused mutations, version stamps |
| `blobs` | Attachment bytes: pending uploads and cached downloads |
| `downloadQueue` | Background download queue |
| `yDocs`, `yDocStates`, `yDocUpdates` | Collaborative documents (editable offline; never evicted with unconfirmed edits) |
| `unsaveableYDocs` | Collaborative edits that can no longer be saved, kept until discarded |

Database lifecycle follows authentication: **sign-in** binds it, **sign-out** flushes pending work (prompting if unsaved) and deletes it across all tabs, and a **lost session (401)** closes it without deleting so offline work survives signing back in. **LTI iframes** ([LTI](./LTI.md)) are the exception: they bind no IndexedDB database and keep drafts and queued writes in tab `sessionStorage`.

## Ending a session

Every teardown runs through `endSession(reason)` in `frontend/src/modules/auth/sign-out/end-session.ts`. The server always invalidates the session before local data is deleted, Yjs edits flush before Dexie closes, and teardown after boot triggers a full page reload (only sign-in navigates in place). A cached **user hint** in `localStorage` lets tabs identify the user before API requests complete.

| Reason | Trigger | Server | Database | Next step |
| --- | --- | --- | --- | --- |
| `sign-out` | Sign-out page (after confirming unsaved edits) | Ends session first (401 counts as done) | Deleted | Loads `redirect` or about page |
| `lost` | 401 from an expired/revoked session | None | Kept (anonymous: deleted) | Auth-only pages load sign-in; others reload |
| `elsewhere` | Another tab switched user or signed out | None | Closed | Reloads current page |
| `expired` | Anonymous session already expired at boot | None | Deleted | Stays in place (nothing rendered yet) |
| `replaced` | `/me` returns a different user than expected | None | Kept | Reloads current page |

## Cold start to live

1. Load user hint and UI preferences from `localStorage`.
2. Bind `localUserDb`, hydrate stores, and restore the query cache (if it times out, run online-only until reload).
3. Resume paused mutations on restore, reconnect, and tab focus.
4. Load memberships, elect one leader tab for the SSE stream, and run catchup.
5. Run route loaders and **background fill** for registered canonical lists (current organization first).

Demos can instead use a **memory-only boot** (`frontend/src/lib/memory-boot.app.ts`), keeping user, cache, and router state ephemeral without `localUserDb`, SSE, a service worker, or account settings.

## A new release

- **Update prompt & idle reload:** New service workers install alongside the running release, prompt open tabs to reload, and auto-reload once all tabs are idle.
- **Unsaved work:** Tabs stay active during recent input, in-flight writes, or unsaved edits registered with `useBeforeUnload`.
- **Version mismatch (`update_required`):** `X-App-Version` headers detect divergence between the API and service-worker tabs. Any sync write rejected with `update_required` stays queued until reload without blocking the update prompt.

<!-- review:unreviewed -->
# Client (React)

This page explains how each browser tab holds server data in a [TanStack Query](https://tanstack.com/query/latest) client, keeps it offline in a per-user [Dexie](https://dexie.org/) database, boots from it and ends its session.

### TL;DR

Every browser tab runs one query client. API requests fill it, live changes patch it, listeners react to it, and a persister writes selected parts to a per-user database. Even file downloads start from what appears in it. **The query client is where all server data comes together**.

## Bigger picture

The browser holds five kinds of state. When you add state, it goes where its kind lives. `localUserDb` is the per-user database described [below](#the-per-user-database).

| State kind | Held by | Persisted in |
| --- | --- | --- |
| Shareable navigation and view state | TanStack Router | URL and browser history |
| **Server entities and resources** | TanStack Query | Selected queries in `localUserDb` |
| Signed-in client state | Zustand | `localUserDb` key/value entries |
| User hint and UI preferences | Zustand | `localStorage`, available before `localUserDb` opens |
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

Every screen reads its server data from the query cache, which holds four kinds:

- **Channel entity lists and details**: plain queries, refetched on membership and channel signals.
- **Canonical product lists**: one complete list per home channel, the channel its rows sit directly in, patched live, narrowed with `select()`.
- **Filtered product lists**: server-side search and sort results. A new row invalidates them.
- **Session queries**: `me`, memberships, invites, unseen counts.

A cached row carries no membership or permission. To decide what the interface shows, ask the permission engine through `useCan`, which reads `meKeys.memberships` ([Permissions](./PERMISSIONS.md#in-the-interface)).

You register an entity's query keys and range fetch once, in its module's `query.ts`. Generic cache and sync code imports no entity's query file.

Canonical lists stay fresh while the stream is healthy. What the sync engine delivers is a plain cache write: an upsert. A list it cannot patch it [invalidates](./SYNC_ENGINE.md#freshness).

A fetch of a synced list belongs to the cache, not to the screen that started it. A screen that leaves never aborts it.

### Imperative reads

A read outside a hook uses only `queryClient.query()` and `queryClient.infiniteQuery()`, in two modes:

- **Cache-first**: `query({ ...options, staleTime: 'static' })` fetches only an entry that holds no data.
- **Own freshness**: `query(options)` fetches an entry its `staleTime` counts as stale, awaited or fired as `void query(options).catch(() => {})`.

Route guards and the seeds of channel and session queries read cache-first.

## Listeners

A feature that follows server data keeps no store of its own. It reacts to what reaches the cache:

- **Enrichment** adds `organizationSlug` for URLs to every cached channel row below the organization.
- **Unseen counts**: sync events bump badge counts.
- **Blob cleanup** clears a locally stored upload once the cache holds its uploaded row.

Signal handlers work the other way: they invalidate the queries a signal names, such as memberships or the inbox.

## Mutations

A mutation shows an edit before the server answers. You define it in its entity module's `query.ts`. It patches every cached query that holds the row, then sends the request. It takes the row the server stored, or fetches it again after a refusal.

A write with an `stx` ([Sync engine](./SYNC_ENGINE.md#selective-sync)) retries a network failure until the server answers. Say a new attachment's create reaches the server and the network drops before the answer returns. Giving up would roll back a row the server stored. The server finds that row by its id and answers the retry with it. Other writes retry a network failure three times.

## Files and blobs

An attachment row is an ordinary product in the query cache. Its bytes live in the per-user database's `blobs` table and never enter the query cache. The [Attachment module](../../frontend/src/modules/attachment/README.md) works from that table:

- **Uploads** are stored locally first.
- **Downloads** follow the cached rows, as far as the device's offline files setting allows.
- **Display URLs** resolve from the local blob first.

## The persister

The persister lets every user work offline. It snapshots the query cache into the per-user database and restores it when the database binds. All browser tabs share that stored cache, and it survives tab and browser restarts.

A refetch that gets no response or a server error keeps the last data on disk, and the restore invalidates it.

The sync cursors are stored with the queries they speak for. When two browser tabs hold different rows of one product query, the disk has one tab's rows and the cursors may be the other's. The restore then [invalidates](./SYNC_ENGINE.md#freshness) that query: it shows at once and refetches.

One version number guards every restore, `appConfig.clientCacheVersion`. A PR that changes the shape of a cached answer raises it by one, and the breaking-change gate in CI fails a breaking OpenAPI diff without a higher number.

A client with an older persisted cache drops its queries and keeps its queued mutations. A browser tab that finds a newer persisted cache, at boot or while it runs, stops writing queries, keeps saving its own queue and looks for the new release.

Paused mutations are persisted too. A running write is persisted only when it carries an `stx`. One cut off by a closed browser tab or a reload is then sent again as a replay.

You opt a query out with `meta: { persist: false }`.

## The per-user database

One Dexie database per signed-in user, `${appConfig.slug}:${userId}`, holds everything durable:

| Table | Contents |
| --- | --- |
| `kv` | Per-user Zustand stores: seen state, navigation, unsaved values, and stores an app adds |
| `queries` and `meta` | Persisted query entries, sync cursors, paused mutations, version stamps |
| `blobs` | Attachment bytes: uploads pending sync and cached downloads |
| `downloadQueue` | Background download work |
| `yDocs`, `yDocStates`, `yDocUpdates` | Collaborative documents the user opened for editing, which stay editable offline. Eviction never drops one with unconfirmed edits |
| `unsaveableYDocs` | Edits that can no longer be saved, kept until the user discards them |

The database follows authentication, not routes:

- **Sign-in** binds it.
- **Sign-out** gives queued writes and uploads a moment to finish, and asks when edits or files are still unsaved. It then ends the session on the server and deletes the database.
- **A lost session** only closes it, so offline work survives signing back in.
- **Going offline** asks the browser to spare it when it clears space: it may hold the only copy of an edit.
- **A load** deletes the database of every user but the signed-in one and the last one.
- **A platform's iframe** ([LTI](./LTI.md)) binds none. Its drafts and queued writes live in the browser tab's session storage.

Signing out in one browser tab signs out every tab of that user. A browser tab whose signed-in user changes in another tab reloads before it resumes queued writes. Those writes stay on disk for their user's next session, until another user signs in on this browser.

Every persisted store says where it lives. A `localStorage` store's name starts with `${appConfig.slug}-`, and signing out keeps it. A per-user store is listed in `localUserStores`, or in `extraLocalUserStores` for your app's own.

## Ending a session

A session ends on a device in the five ways of the table below. Each goes through one function, `endSession(reason)` in `frontend/src/modules/auth/end-session.ts`, and five rules hold for all of them:

1. A stored user is signed in until a lost session's 401 or its expiry, on any page.
2. The server ends the session before the browser forgets anything.
3. The query cache and the queued writes leave memory before anything waits. Collaborative edits are stored before the database closes.
4. Ending a session after boot loads a page. Only signing in happens in place.
5. A load leaves only the databases of the stored user and the last user.

The **user hint** tells a browser tab who is signed in before any request answers: the stored `user` and `lastUser` in `localStorage`.

| Reason | When | Server | Database | Hint | Then |
| --- | --- | --- | --- | --- | --- |
| `sign-out` | The sign-out page, after it asks about unsaved edits | Ends the session first. A 401 counts as done | Deleted | Both forgotten | Loads `redirect`, else the about page |
| `lost` | A lost session's 401 | None | Kept. Anonymous: deleted | `user` forgotten. Anonymous: both | A page that needs an account loads sign-in with the way back (anonymous: the about page). Any other page loads again |
| `elsewhere` | Another browser tab stored another user, or none | None | Closed | Untouched: the other tab wrote it | Loads the page again |
| `expired` | At load, an anonymous session past its expiry | None | Deleted | Both forgotten | Stays: nothing has rendered yet |
| `replaced` | `/me` names another user than the current one | None | Kept | `user` forgotten | Loads the page again |

## Cold start to live

A browser tab boots from cached data first, then goes live, in eight steps:

1. The user hint and UI preferences load from `localStorage`, before any request.
2. The app route waits until the per-user database is bound, its stores hydrated and the cache restored from it. A database that does not answer in time is closed: the browser tab runs online without it until its next load.
3. Paused mutations resume once the cache is restored, and whenever the app comes back online or regains focus.
4. The app reads the memberships, so the first catchup covers every organization of the user.
5. One browser tab is elected the leader tab and holds the stream. Each tab runs a catchup.
6. Route loaders fill the current view.
7. A **background fill** loads the lists your app names, current organization first.
8. From then on the stream keeps the synced lists fresh, and a catchup on each reconnect fetches what it missed.

## A boot that keeps nothing

A page load can keep nothing on the device, as a demo on sample answers does. Your app describes such a boot in `frontend/src/lib/memory-boot.app.ts`: where its router opens, what answers its requests and what shows over its layout. The template's stub describes none.

Such a boot holds its user, its cache, its interface choices and its router's history in memory. It binds no per-user database, opens no stream, registers no service worker and reports nothing. Its signed-in layout shows the navigation, the content and the overlays its pages open. The account sheet offers no account settings and no sign-out.

## A new release

The service worker of a new release installs beside the running one and waits. Every open browser tab then shows a prompt. When the docs hold a changelog, the prompt names the new version and the day the tab's release fell behind, and the version opens that changelog in a new tab on the new release. The release takes over when a person reloads through it.

A waiting release also takes over by itself once no browser tab is in use. A tab is in use for some minutes after its last input. It is also in use while a form holds unsaved changes, and while a write is on its way.

Browser tabs that are not in use reload onto the release. A tab in use keeps its prompt, and follows once it is idle and online. A screen nobody touches follows each release this way, such as a dashboard on a wall.

Unsaved changes count once a form passes them to `useBeforeUnload`. That hook also asks before the page closes. Unsaved work your app keeps anywhere else needs the same call.

The API names its release in `X-App-Version` on every answer, and a page that a service worker controls names its own on every request. A page that hears another release looks for the new release. A request from such a page that the API cannot accept is answered `update_required`. A sync write refused that way stays stored and is sent again until the releases match.

While a write waits this way the prompt says a reload sends it, and the write does not keep its browser tab in use.

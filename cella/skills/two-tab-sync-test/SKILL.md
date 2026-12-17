---
name: two-tab-sync-test
description: Drive two signed-in browser tabs or two users with playwright to verify or diagnose realtime sync at runtime, for entity changes (CDC → SSE → fetch prioritizer → cache patch) and for collaborative descriptions (Yjs relay → materialized row, outside writes, offline, a relay outage).
---
<!-- review:reviewed by:flipvanhaaren (2026-12-12, 17da7ecb) -->

# Two-tab realtime sync testing

Use when a live-sync symptom needs runtime evidence ("create doesn't show up in the other tab", "typing doesn't reach the other editor", "offline edits are gone") or to verify sync changes end-to-end. Two drivers, each a fixed matrix with per-tab console, network evidence and screenshots:

- `two-tab-driver.mjs`: one user in two tabs. Rename control, create, delete-fresh, delete-preseeded, description typing and materialization, reload truth-check.
- `description-driver.mjs`: two users (and a third who may only read) on one description. Cursors, materialization while typing, an outside write, offline from storage, a relay outage, sign-out with unsynced edits, two offline tabs, a delete under unsaved edits.

## Preconditions

- A healthy dev stack in the checkout under test, its stdout captured ([verify, Launch](../verify/SKILL.md#launch)). The driver reads that checkout's URL and cookie name.
- The description experiment needs the relay (`appConfig.services.yjs.enabled`, on by default).
- Postgres probes: `psql <DATABASE_ADMIN_URL from .env>` (e.g. a row's `seq`, `deleted_at` or `description` after an action).
- Never act in the org a human is testing in (watch the request log for their active org); pick another seeded org.

## Auth: a minted session

The driver mints a session for each user and signs it out when it ends ([verify, Drive](../verify/SKILL.md#drive-browser)).

- **Default, the bench user** (needs `pnpm --filter backend bench:seed` once): `xbench-user-0000@xbench.local` is admin of `xbench/xbench-org`. The seed sets that tenant's attachment quota to unlimited, so every experiment runs there, creates included.
- **Any other seeded org**: pick an admin and pass `EMAIL` and `ORG_PATH`.
  `SELECT o.tenant_id, o.slug, m.role, e.email FROM organizations o JOIN memberships m ON m.organization_id = o.id JOIN emails e ON e.user_id = m.user_id WHERE o.slug <> 'xbench-org' ORDER BY o.slug, m.role LIMIT 20;`
  An org at its tenant's attachment quota (`appConfig.defaultRestrictions.quotas`) answers creates with **403 `restrict_by_app`**.
- **The description driver's users**: `EMAIL` and `EMAIL_B` both edit (bench users 0000 and 0001 by default), `EMAIL_VIEWER` may read the row and not update it. With the template's permissions that is a `member` who did not create the row; every bench member is an admin, so the read-only experiment needs another org and is skipped without `EMAIL_VIEWER`.

## Run

From the repo root:

```
[EMAIL=<email>] [ORG_PATH=<tenantId>/<orgSlug>] OUT_DIR=<scratch> \
  node cella/skills/two-tab-sync-test/two-tab-driver.mjs
```

Writes `evidence.json` (every console line / range fetch / assert, ms timestamps) and `shots/*.png`. Tab A acts, tab B observes. Asserts print PASS/FAIL live. The first line, `target`, names the URL and cookie in use: check it against the stack you mean to test.

```
[EMAIL=<editor>] [EMAIL_B=<editor>] [EMAIL_VIEWER=<member>] [ORG_PATH=<tenantId>/<orgSlug>] \
  [ROW=<name>] [DELETE_ROW=<name>] [ONLY=live,typing,outside,viewer,offline,outage,signout,tabs,delete] \
  [RELAY=ws://localhost:<port>] OUT_DIR=<scratch> \
  node cella/skills/two-tab-sync-test/description-driver.mjs
```

Writes `description-evidence.json` and `shots/*.png`, about two minutes for the whole matrix. User A acts, user B keeps the description of `ROW` (the first row by default) open and observes; server truth is read through the API. It ends with the count of passed asserts and exits 1 when one failed.

A relay change in a worktree runs beside the main stack, with no stack of its own: start that checkout's relay alone, pointed at the main backend (`BACKEND_INTERNAL_URL=<the main backend's internal URL> pnpm --filter yjs-relay dev`; it listens on the worktree's own relay port and, with the same `.env` values, shares the database and the token key), then run the driver from the main checkout with `RELAY=ws://localhost:<that port>`. Every editor socket of the run goes to that relay, and the main stack serves the rest.

## Reading the evidence: entity changes

| Evidence | Meaning |
|---|---|
| `[TabCoordinator] Acquired leader lock` in one tab, `[Stream] Not leader, listening to broadcasts only` in the other | election ran; only the leader opens SSE (`sse-connect` GET; the POST on the same path is catchup, which a follower also sends once when it connects) |
| `[handleProductChange] attachment:<action> rows=<n>` in tab B console | the change crossed SSE + BroadcastChannel |
| `Echo: skipped data fetch` in tab A | acting tab suppressed its own event (correct; `sourceId` is per-tab, uuidv7 at page load) |
| `[CacheOps] Range fetch: <type> after a until b answered N entities` + network `GET …?afterSeq=a&untilSeq=b` | prioritizer flushed and fetched |
| range response `results` (id, name, `deletedAt`, seq) | payload truth; a range fetch includes soft-deleted rows, as tombstones without a name |
| `[Catchup] Away longer than tombstones live → synced data refetched` | the device was away longer than `appConfig.retention.deletedDays` less 30 days (`caughtUpAt` in `syncStore`). To test it, move `sync.caughtUpAt` back in the `rq` row of the per-user database's `meta` table and reload |

Decision rule: **no console change line and the API's `cdc` component is not healthy** (its `reason` says why) → CDC (read its log), not the client; **no console change line otherwise** → SSE/leader/broadcast layer; **change but no fetch** → fetch prioritizer/cursor (check the cursor of the organization and product type in `syncStore`, `frontend/src/query/sync/sync-store.ts`); **fetch contains the row but UI unchanged** → cache-patch layer (`applyRange` in `frontend/src/query/sync/sync-cursor.ts`).

`Became leader, reconnecting...` follows whenever a tab gains leadership with no open stream: at startup, or when the leader tab closed ([Client](../../docs/CLIENT.md#cold-start-to-live)). A tab with the changed rows on screen fetches at once while it is visible. A hidden tab reads them on the background tier, 2 to 30 s later, and Chromium throttles its timers to about 1 s: use generous assert windows.

Creates not propagating: check `writeServerRows` in `cache-ops.ts` first.

## Reading the evidence: descriptions

Typing does not ride the entity path. Keystrokes go editor → relay socket (`/yjs/<entityId>`) → the other editors. The relay materializes the document a few seconds after the last keystroke ([Materialize](../../../yjs/README.md#materialize)), and the written row then travels the entity path like a rename.

| Evidence | Meaning |
|---|---|
| `relay-http yjs/token` 200, then `relay-connect ws://…/yjs/<id>` in both tabs | each editor got a token and joined the document |
| EXP5 live: the typed text in tab B's editor | the relay broadcasts |
| `relay-http yjs/pull` or `yjs/push` | the socket is out of reach; the editor syncs over HTTP through the API |
| EXP5 materialized: a `range-fetch` item with `hasWatchedText: true` | the relay wrote the row and it crossed CDC → SSE → fetch |
| `descriptionMaterialized` after the reload | server truth |

Decision rule: **no `relay-connect`** → token or socket (the `yjs/token` status, the relay process, the `/yjs` proxy); **connected but no live text** → relay session and broadcast (`yjs/src/collab/relay.ts`); **live text but no materialized row** → compaction and materialization (`yjs/src/collab/compaction.ts`, the backend's `/internal/yjs/materialize`); **materialized row fetched but the cell is stale** → the cache rule for Yjs-owned fields (`registerDescriptionColumns`).

The table cell of an editing tab proves no materialization: its own editor already patched the cache. Only the range fetch and the reload show the server row.

The description driver's experiments, by their `ONLY` name:

| Experiment | Passes when | A failure points at |
|---|---|---|
| `live` | typed text reaches the peer, its cursor follows a burst of arrow keys to where it ends, and leaves when the sheet closes right after a move | relay broadcast and the awareness rate window (`yjs/src/collab/relay.ts`) |
| `typing` | the server row holds the text while nonstop typing goes on (about 10s in) | the max-wait compaction (`resourceLimits.compaction.maxWaitMs`) and materialization |
| `outside` | a description written through the API shows in both open editors, with no reconnect and no toast | `recordYjsOutsideWrite` and the relay's log listener |
| `viewer` | a user without update rights gets the static only: no token request, no socket | `canEdit` in `collaborative-blocknote.tsx` |
| `offline` | a stored document opens editable offline, keeps its edit across a reopen, and syncs once online with no notice | `stored-docs.ts` and `store-writer.ts`, and the load before connect in `connection-document.ts` |
| `outage` | the limited-sync status after about 5s, edits crossing over HTTP both ways, the socket back with no reload | `http-transport.ts` and the transport switch in `connection.ts` |
| `signout` | the sign-out page lists the unsynced document, "keep editing" stays signed in, the edit is materialized once a server is in reach | `modules/auth/unsaved-edits-dialog.tsx`, the resume of stored documents |
| `tabs` | two offline tabs of one user show each other's edits, and both reach the server row | `tab-channel.ts` |
| `delete` | a row deleted under unsaved edits brings the copy-or-discard notice and the deleted status | `parked-edits.tsx`, the relay's 4410 close and the routes' 404 |

`relay-http` lines with route `pull` or `push` during `outage` are the HTTP transport at work; the same lines in any other experiment mean the socket failed there.

## Gotchas

- Upload button: match exact name `Upload`; `/upload/i` also hits the page-header "Upload cover" button (org cover-image editor).
- Upload dialog: hidden `input[type="file"]` inside the dialog; `setInputFiles` then click the `Upload 1 file` button. Use a tiny PDF (an image opens the image-editor step). Upload succeeds without S3 (local-first fallback); the `POST …/attachments:batch-create` (201) is what matters.
- Table: rows virtualized (~15–20 in DOM), sorted `createdAt desc` so new rows are in the viewport. Selectors: row `.dg-row`, name `span.truncate.font-medium`, row checkbox `[aria-label="Select"]`, rename = dblclick name cell → `input[data-slot="edit-cell-input"]` → Enter, delete = checkbox → destructive `Delete` bar button → confirm dialog `Delete`. Match a row by its exact name: bench rows are numbered, so `… 2` is also the start of `… 20`.
- Description editor: dblclick the row's description cell (find the column by its header) → sheet `[role="dialog"]` with the row name as heading → `.bn-editor[contenteditable="true"]`. Remote cursor labels sit inside the editor's text: cut `.bn-collaboration-cursor__base` before matching.
- Caret: the editor reads a moved caret a moment later, so text typed straight after a click or `Meta+ArrowDown` goes to the caret before it (two users clicking the same spot then type into each other's text). Set the DOM selection (`selectAllChildren` + `collapseToEnd`) and wait about 150ms. A fresh editor also places its own caret right after it shows: wait half a second before the first key.
- Cursors: typing moves no cursor, which sticks to its neighbouring character; clicks, arrow keys and selections do. A peer's view trails a move by up to half a second: poll for it. The relay rate-limits awareness (`resourceLimits.awareness.framesPerSecond`).
- Relay outage: DevTools "Block request URL" and CDP `Network.setBlockedURLs` do not stop WebSocket handshakes. Route the socket with playwright (`context.routeWebSocket(/\/yjs\//, …)`: `connectToServer()` passes it through, closing the routed sockets drops it) or stop the relay process. A routed socket that is bridged by hand, with no `connectToServer()`, shows in no `page.on('websocket')` event: count sockets in the route handler. `setBlockedURLs` does block the HTTP pull and push. `context.setOffline(true)` leaves an open socket open; the app's own online handler disconnects the editor.
- Two users (cursors, a member who may only read): one browser context per user, each with its own minted cookie, as `description-driver.mjs` does. The two tabs of `two-tab-driver.mjs` share one session.
- A description written through the API (an outside write) needs an HLC in `stx.fieldTimestamps.description`, else 400: `description-driver.mjs` builds one.
- Offline console noise: S3 thumbnail CORS failures + `[DownloadService] … marked as failed` are harmless. Thumbnail fetches in a large org also use up the presigned URL rate limit.
- Backend request logging is off for the xbench tenant (bench identity); use DB probes there.
- Leftovers: the two-tab driver renames one row, soft-deletes one pre-seeded row, leaves a probe row tombstoned and a probe line in one description. The description driver leaves probe lines in the description of `ROW` and soft-deletes `DELETE_ROW` (the second row by default; `ONLY` without `delete` keeps it). `pnpm --filter backend bench:seed` restores xbench; faker orgs are throwaway.

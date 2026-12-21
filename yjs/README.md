<!-- review:unreviewed -->
# Yjs relay

This page explains how the Yjs relay enables real-time collaborative editing of [BlockNote](https://www.blocknotejs.org) descriptions using [Yjs](https://docs.yjs.dev).

### TL;DR

Editors collaborate live on an entity's description, and every update is persisted before peers see it. The relay initializes each document from the entity's saved description, broadcasts updates between editors, and periodically materializes the merged result through the API's normal update pipeline. Direct API writes merge into open sessions without interrupting editors.

## How it fits

The relay keeps active documents in memory while editors are connected, appends every update to Postgres (`yjs_updates`), compacts merged state into the **base** (`yjs_documents`), and writes merged descriptions back through the API after a pause in typing ([Materialize](#materialize)).

```text
BlockNote editors
        │  Yjs updates + awareness over WebSocket
        ▼
Yjs relay
  ├─ authorize connections and fan out live updates
  ├─ append updates to `yjs_updates`, compact into `yjs_documents`
  ├─ relay rows appended elsewhere (outside writes, other relays) via LISTEN
  └─ materialize changed content through the API
        │
        ▼
entity description + derived fields
        │
        ▼
Postgres → CDC → SSE → non-editing viewers
```

Code layout: `backend/src/modules/yjs/` (tokens and internal-only materialize route), `yjs/src/` (relay), and `frontend/src/modules/common/yjs/` (editor protocol). The socket extends `y-protocols` with token refresh, seed validation, persistence confirmations, and rejection notices.

## Who may edit

Only users with `update` permission on the entity can edit collaboratively, checked by both the API and the relay. The API issues a 90-second Yjs token per entity; the editor refreshes it over the open socket before expiry, and a rejected refresh closes the socket within 90 seconds.

- **No token minting on the relay:** Holds only the public verification key.
- **Same-origin only:** Cross-origin pages cannot open a socket.
- **No existence leak:** Rejected requests return the same error whether the entity exists or not.
- **Tenant from the row:** Tenant and organization context come from the entity row, never the token.

**Presence** (peer cursors, names, and upload indicators) is purely cosmetic and client-supplied. Colors are validated as hex and cleared on disconnect, while actual edits always attribute to the authenticated Yjs token.

## Document lifecycle

### Session lifecycle

- **Seed:** On first edit, the server creates a deterministic **seed** (and **seed ID**) from the entity's saved description without writing to the log. Offline clients derive the same seed ID from their cached description and merge cleanly on reconnect; diverging seed IDs (separate histories) merge block-by-block or prompt the user to copy on conflict. Descriptions with unknown block types refuse to open rather than risking overwriting content with an empty document.
- **Edit:** Every update appends to `yjs_updates` before broadcasting and confirms back to the sender; reconnecting clients upload offline edits the same way.
- **Cleanup & deletion:** After the last editor leaves, the session materializes, compacts, and evicts from memory (startup and periodic sweeps catch any logs left by crashes). Documents survive disconnects and restarts and are deleted only with their entity.

### Materialize

After a pause in typing (and periodically during sustained typing), the relay merges base + log and posts the result to the API's `yjsMaterializer`. It runs standard update validation and permission checks as the newest editor who still has update access, timestamped at the last keystroke so any later direct API write wins regardless of arrival order. From there, changes propagate via the normal [Sync engine](../cella/docs/SYNC_ENGINE.md).

**Compaction** folds updates into `yjs_documents` only after the entity row reflects them, permanently dropping deleted text.

### Outside writes

Updates made outside the relay (REST, MCP, imports) do not interrupt active sessions. Inside the same transaction, the API converts the updated blocks into a Yjs update and appends it to `yjs_updates`, reaching active editors live via Postgres `LISTEN`.

## Durability and failure

Confirmed edits survive crashes because every update is persisted before broadcasting. If the relay is unreachable while the API is up, clients fall back to authenticated HTTP pull/push routes on the same `yjs_updates` log.

| Failure | Behavior |
| --- | --- |
| Client offline | Opened documents stay editable in `localUserDb` (never evicted with unconfirmed edits); uncached ones seed from the cached description unless the entity's create is still queued. |
| API rejects document (size/depth) | Updates stay in `yjs_updates`; relay editors see a validation banner and can shorten content until it saves. |
| Access revoked mid-session | Socket closes when the 90s token expires; prior edits materialize under the newest editor who still has update access (otherwise the log waits). |
| Outside write conflicts with live typing | Outside write overrides differing blocks; concurrent edits in untouched blocks survive, while edits inside removed blocks are dropped. |

If the relay permanently closes a session or the entity is deleted, the editor turns read-only and offers unconfirmed edits to copy before discarding.

## Operational constraints

- **One relay per document (normally):** Two relays serve one document only briefly during a rollout.
- **No server-side edit history:** Compaction merges into a single state, dropping deleted text permanently; undo/redo lives on the client.
- **Keep BlockNote schemas aligned:** Shared BlockNote schema changes must match the frontend editor binding.
- **Eventual materialization:** Entity rows lag live typing by at most ~10 seconds (plus retry delay), trading keystroke writes for one write per materialization.

<!-- review:unreviewed -->
# Yjs relay

This page explains how the Yjs relay lets people edit [BlockNote](https://www.blocknotejs.org) descriptions together with [Yjs](https://docs.yjs.dev).

### TL;DR

People edit a description together, live, and every edit is stored before anyone else sees it. The Yjs relay starts each document from the stored description, passes edits between the editors and has the API materialize the merged result as an ordinary update of the entity. A description written through the API ends nobody's editing session: it joins the open document.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Document** | The collaborative state of one entity's description, kept as long as the entity exists. |
| **Base** | The part of a document the entity row already holds, as one merged state (`yjs_documents`). |
| **Log** | The updates not yet folded into the base, in arrival order, each with its sender (`yjs_updates`). Base plus log is the document. |
| **Seed** | Creating a document from the stored description. An offline client builds the same one. |
| **Seed id** | The identity of one seed. A client drops a document of another seed id, since two seeds are two histories. |
| **Collab session** | What a relay keeps in memory for a document with connected editors. |
| **Materialization** | Writing the merged document to the entity row through the entity's materializer, which runs its ordinary update operation in the API. |
| **Compaction** | Folding the log into the base, once the entity row holds it. |
| **Outside write** | A description written by anything but the relay, such as a REST update. It joins the open document as an edit. |
| **Retirement** | Deleting a document because its entity was deleted. |

## How it fits

The relay sits between the editors and the API. It keeps the open document of each description being edited, and the API keeps the entity row the rest of the app reads. After a pause in typing, the API writes the merged description through its normal update pipeline ([Materialize](#materialize)).

```text
BlockNote editors
        │  Yjs updates + awareness over WebSocket
        ▼
Yjs relay
  ├─ authorize connections and fan out live updates
  ├─ append every update to `yjs_updates`, compact into `yjs_documents`
  ├─ relay rows others appended (outside writes, other relays), woken by LISTEN
  └─ materialize changed content through the API
        │
        ▼
entity description + derived fields
        │
        ▼
Postgres → CDC → SSE → non-editing viewers
```

The backend counterpart in `backend/src/modules/yjs/` issues Yjs tokens and serves the materialize route on its internal listener only. The relay itself is `yjs/src/`, and the editor's side of the protocol is `frontend/src/modules/common/yjs/`.

The socket speaks the update and awareness messages of y-protocols plus four message types of its own: a fresh Yjs token, a document's seed id, the confirmation of a logged update, and whether the entity refuses the document as it stands. A stock y-websocket client can edit until its Yjs token expires, but it skips the seed id check and reports every confirmation and refusal as a message it cannot read.

## Who may edit

Only users who may update an entity edit its description together, and both the API and the relay check it. The API issues a Yjs token per entity, for 90 seconds. A valid Yjs token opens the socket, and the relay then asks the permission engine itself whether this user may update this row.

A socket lives no longer than its latest Yjs token: before it expires, the editor fetches a fresh one and sends it on the open socket. When the API refuses that fetch, the socket closes within those 90 seconds.

Four rules keep that safe:

- **No minting on the relay.** It holds only the public half of the signing key.
- **One origin.** A page on another origin than the app's cannot open a socket.
- **No existence leak.** A refusal tells nobody whether the entity exists.
- **Tenant from the row.** The document's tenant and organization come from the entity row, never from the Yjs token.

### Presence

Presence shows each editor's cursor and name to the others, and the blocks a client still uploads a file into, which other editors show as uploading. It is cosmetic, and three rules keep it so:

- **Checked shape.** The relay passes on a cursor only when its colour is a hex colour and its name is short text. Every peer's editor turns a cursor's colour into CSS.
- **No proof of identity.** The name and colour are whatever the client sends. Every update is logged under the user its Yjs token names.
- **Own cursors only.** A socket announces only its own cursors, and they leave with it. Nobody moves or removes someone else's.

## Document lifecycle

A collab session holds a document in a relay's memory while people edit it. The document itself lives as long as its entity.

### Seed

A document starts from the description the entity row holds. The first time a description is opened for editing, over the socket or over HTTP, the server seeds its document from it. Seeding writes nothing to the log: opening an untouched description never updates the entity.

A client can start editing offline, from a document it builds itself. A seed and its id follow from the entity and its description alone: an offline client that never stored the document builds the same seed from its cached description and lets the user edit. Its next Yjs connection merges both as one history.

When the server's document started from another description, the seed ids differ: the offline edits merge block by block, or on a conflict are offered to copy.

A description the server cannot convert, such as one with a block type it does not know, is not opened: an empty document in its place would replace the description at the next materialization.

### Edit

Each update is appended to the log before it is sent to the other editors. Peers only ever see durable content, and a client needs no final flush. The relay confirms every logged update to its sender: a client knows when the relay holds all its edits. On connect, edits made while disconnected upload like any other.

### Materialize

Materializing writes the open document to the entity row, where the rest of the app reads it. After a pause in typing, and periodically while typing goes on, the relay merges base and log. It sends the result to the API with the editors since the last materialization.

The API hands it to the entity's materializer, which runs the normal update operation and its permission check as the newest of those editors who may still update the entity. The written description counts as edited when the last of their typing arrived: a direct write made after that wins, whichever is stored first. From there the written row reaches everyone else like any other change ([Sync engine](../cella/docs/SYNC_ENGINE.md)).

To make a product's description collaborative, you declare a materializer for it as `yjsMaterializer` in the `product` block of its `defineBackendModule`. Only a product with a materializer persists collaborative content. The template declares the attachment update operation as its materializer.

The log holds every edit the entity has not received yet: the relay compacts a materialization's updates only once the entity row holds them. A sentence removed from a description does not stay in the stored document.

### Outside writes

A description written by anything but the relay (a REST update, an MCP tool, an import) does not end open collab sessions. The API turns the written blocks into an update to the document and appends it to the log, in the same transaction as the write.

Say an MCP tool rewrites a description while two people type in it. Both keep typing, and the tool's text reaches their editors as one more edit.

### Over HTTP

A client that reaches the API but not the relay keeps working through the API's pull and push routes. They authorize as the Yjs token route does. A push is appended to the same log, and open collab sessions receive it like any other append.

### Leave

After its last editor disconnects, a collab session stays in memory for a while: a reconnect reuses it. Then it materializes and compacts once more and is forgotten. The document stays. A sweep, at boot and periodically, materializes the logs no collab session holds, such as those a crash left behind. A collab session that opens on such a log materializes it after the first pause, without waiting for an edit.

### Deletion

A document outlives its collab sessions, relay restarts and offline editors: a client that returns merges into the same history. It is retired only together with its entity.

## Durability and failure

A crash loses nothing a client had sent: every update is logged before it is passed on.

| What happens | What follows |
| --- | --- |
| A client goes offline | It keeps editing and reconnects with backoff. A document with unconfirmed edits is never thrown away, and the browser tab asks before it unloads while no per-user database keeps them. |
| The client is offline | A document the user opened for editing is stored per user and stays editable, its unconfirmed edits included. One never stored here opens from the cached description, unless the entity's create is still queued. |
| The relay is out of reach, the API is not | The editor continues [over HTTP](#over-http) and switches back once the socket works again. |
| The relay ends a session for good | The client stops reconnecting and the editor turns read-only with a notice. Edits that can no longer be saved are offered to copy before they are discarded. |
| The API is unavailable, or refuses the write | The log stays, and materialization is retried after a growing wait while an editor stays connected, at the next pause in typing, when the collab session ends and then by every sweep. |
| The API refuses the document as it stands: too large, or nested too deep | The log stays as for a retry. Everyone editing it through the relay sees why above the editor, which stays editable, until a shortened document is written. A client over HTTP is not told. |
| The relay restarts | Clients reconnect into the same history, and their sessions or a later sweep materialize what the crash left. |
| Access revoked | The socket closes within 90 seconds, at the expiry of its last Yjs token, and cannot reconnect. What was typed before then is materialized under the newest editor who may still update the entity; when none may, the log stays until a write succeeds. |
| Entity deleted | Its document is retired: collab sessions end at once and each client stops, offering its unconfirmed edits to copy. |
| Description written outside the relay | It overrides earlier edits where it differs. Concurrent edits in blocks it keeps survive, and text typed into a block it removes is lost with the block. |
| The log listener drops | It reconnects with backoff, every collab session catches up, and health reports `degraded` meanwhile. |
| A live change arrives during editing | A fetch that lags the relay cannot undo what the editor shows. |

## Operational constraints

- **One relay per document is the normal case.** During a rollout two relays serve one document.
- **No server-side edit history.** The base is one merged state, which lets compaction drop deleted text for good. Undo, redo and per-edit history live in clients.
- **Schema must stay aligned.** When you change the shared BlockNote schema or the frontend binding, keep the two matched.
- **Materialization is eventual.** The entity row lags the open document by at most ten seconds while someone types, plus any retry delay. In return, the entity row takes one write per materialization, not one per keystroke.

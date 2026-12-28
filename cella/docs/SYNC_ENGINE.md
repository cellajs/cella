<!-- review:reviewed by:flipvanhaaren (2026-12-17, 1f43c6db) -->
# Sync engine

This page explains how data syncs across clients.

### TL;DR

The server announces changes over a live SSE stream: product updates as **changes** and non-product updates as **signals**. Clients then fetch the rows via normal REST endpoints, reusing standard authentication, permissions, and caching instead of duplicating them on the stream.

## Selective sync

Only `product` rows sync; a `channel` is a container for products. The template ships `organization` (channel), `attachment` and `bundle`. Collaborative rich-text editing is handled separately by [Yjs](../../yjs/README.md).

| Concept | Meaning |
| --- | --- |
| **Sequence (`seq`)** | Monotonic per-organization counter shared across all product types |
| **Frontier / Cursor** | Server's latest `seq` (**frontier**) vs the `seq` up to which a client's cache is complete (**cursor**) |
| **Lane** | One `(organization, productType)` sync scope; catchup authorizes and tracks each lane independently |
| **Range fetch** | List request (`?afterSeq=X&untilSeq=Y`) returning rows in that sequence range, including tombstones |
| **Tombstone** | Soft-deleted row stub (`id`, `seq`, channel IDs, no content) so offline clients learn about deletions |
| **`stx`** | Edit time of each scalar field of a product row, in epoch milliseconds; an update sends it for the fields it changes |

## How a change flows

Renaming attachment `a42` in `org1` with two browser tabs open:

```text
tab A ──PATCH──▶ API ──UPDATE──▶ Postgres
  ▲               │                 │ WAL commit
  └── saved row ──┘                 ▼
                               CDC (logs activity, assigns seq, updates counters)
                                    │ internal socket
                                    ▼
                               API activityBus (filters by read permissions)
                                    │
tab B ◀── SSE change event ─────────┘ (row IDs + seq + mutation metadata)
  │
  └── GET ?afterSeq=6&untilSeq=7 ──▶ API ──▶ rows ──▶ tab B's cache
```

- **Permission filtering:** The API checks read access for each subscriber before sending any SSE event, using the same permission engine as REST.
- **Own changes:** Tab A fetches its own change like any other. A row with a write pending when the fetch starts, or saved during it, is left out.
- **Same path on reconnect:** Catchup uses the exact same range fetch (cursor `3` and frontier `7` become `GET ?afterSeq=3&untilSeq=7`).

## Changes and signals

| | Change | Signal |
| --- | --- | --- |
| Represents | A `product` row create, update, or delete | A registered non-product event (e.g. `membership.changed`, `channel.deleted`, `channel.updated`) |
| Produced by | CDC from a committed row | API code after commit, or CDC from a captured table |
| Sent to | Subscribers with read access to the row | One user, or readers of the affected row |
| Missed while offline | Catchup fetches the sequence gap | **Durable** signals compare a server counter and run, once more also after a live delivery; **ephemeral** signals are dropped |

When a channel is deleted, its nested channels and products cascade-delete without per-row change events; readers receive a single `channel.deleted` signal instead.

## Delivery and access

- **Ordering and batching:** Product changes in an organization share one commit-order sequence; deliveries are idempotent and burst-batched per product type and channel (sending only the latest change per row).
- **Drafts:** Draft products do not sync until published, when they arrive as a create.
- **Moves:** If an update moves a row outside a subscriber's read access, that subscriber gets a `moveOut` event and drops it locally; subscribers who can read both locations get a normal update.
- **Row access:** Checked before every range fetch and SSE `change` event ([Permissions](./PERMISSIONS.md)).
- **Frontier:** Catchup returns a lane's frontier to every user who can read rows of that product type in the organization, including users who can read only some of them. Those users learn that activity occurred, not what it was.
- **Moves while away:** A range fetch cannot report a row that moved out of a user's read access. For users who read only part of an organization, catchup also returns the `seq` of the lane's last move, and a client that has not stored that value refetches the lane once.

### Range response cache

When many members view the same organization and one row changes, every client fetches the same range at once. Product list routes can opt into `xCache: [rangeResponseCache('<type>')]` so identical requests share a brief cached response after passing auth and permission guards ([Failure modes](./sync-engine/FAILURE_MODES.md#range-response-cache)).

Entries are keyed by permissions, organization roles, and token/API-key scopes, invalidated on this process's tenant writes, bypassed whenever a filter is present, and excluded from read rate limits.

## Client sync

### Catchup and applying events

On every stream connect, catchup refetches the user's memberships, posts one lane per organization and product type, and receives the frontier of each lane the user can read, and signal counters (see [API reference](/docs/schemas) for SSE frame schemas). Sequence gaps queue as range fetches: visible lists fetch immediately and off-screen lanes fetch in the background. Live events range-fetch creates, updates and tombstones, and drop `moveOut` rows.

A lane has no cursor on a device's first connect, after a full reset, or when the user has just joined its organization. Catchup then sets the cursor to the frontier and invalidates the lane's cached queries, as they may have been fetched before that frontier.

### Freshness

**Every cached product query holds all changes up to its lane's cursor, or it is invalidated.** Cursors update atomically with cache patches or invalidations and persist together.

Invalidated lists remain readable offline and refetch when opened (or on reconnect). Sync invalidates:

- Filtered or partial lists it cannot safely patch in place
- Every query in a lane after a failed or oversized range response
- Every query in a lane when one of its rows moved to another channel while the client was away
- Every query in an organization when the user's roles change
- Every synced query after CDC rebuilds its sequence counters

## Embeddings

A product can reference other products via an ID array column declared in `appConfig.productEmbeddings` (**host** → **embedded**). Host and embedded rows sync independently, and embedded updates patch cached host copies. When an embedded row is deleted, CDC strips its ID from hosts, and `lifecycle` controls cleanup:

- `shared`: Embedded rows live independently.
- `owned`: Nightly retention soft-deletes embedded rows no host references. Attachments homed at an `attachmentUploadTargets` channel stay, as people upload them there directly. Visitors of a shared host can also download its owned attachments.

For side effects outside embeddings (such as seeding rows on create or restricting who can join a channel), register a handler with `onMutation` on the mutation bus. API writes for channels, products, standalone memberships (`membership.created`, `membership.deleted`), and invitations (`invitation.created`) dispatch inside the write's transaction, and throwing rejects the write.

## Writes and offline merge

Product mutations patch the cache optimistically, pause in IndexedDB when offline, and replay sequentially per tab. Network errors, 5xx responses, and 429s retry until the server responds; 4xx errors fail immediately. See [Paused writes](./CLIENT.md#paused-writes) for queue mechanics and edge cases.

### Merge metadata

Synced tables store in `stx` when each scalar field was last edited, in milliseconds, and the later edit wins (array fields merge `{ add, remove }` deltas). Edits carry the client's server-adjusted clock so later edits win regardless of arrival order. Conflicts never return an error: losing fields are ignored, and missing or future timestamps default to server arrival time.

## Resilience and multi-tab

Reads and writes never wait on CDC or SSE. If the stream disconnects or CDC stops, the API serves REST normally, synced queries fall back to stale-time refetches, and clients reconnect with backoff and catch up automatically. Only counter rebuilds, lost replication slots, or devices offline past tombstone retention force a one-time full refetch. See [Failure modes](./sync-engine/FAILURE_MODES.md) and [CDC recovery](../../cdc/README.md#failure-and-recovery).

### Multiple browser tabs

One elected leader tab (via Web Locks) owns the SSE connection, runs catchup, and broadcasts events to follower tabs, which apply them against their own cursors. New followers run one catchup on open, and another tab takes over automatically if the leader closes.

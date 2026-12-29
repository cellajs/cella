<!-- review:unreviewed -->
# CDC

This page covers CDC: a service that reads committed Postgres changes via [logical replication](https://www.postgresql.org/docs/current/logical-replication.html) and feeds the sync engine.

### TL;DR

**Change Data Capture (CDC)** reads committed WAL changes from Postgres, persists activity history and **sync counters** (`channel_counters`), assigns commit-order sequence numbers to product changes, and forwards batched messages to the API for SSE fan-out. If CDC stops, the REST API and database continue working normally.

## Pipeline

CDC reads all tables in the backend's entity and resource table maps through one publication (`cdc_pub`) and **replication slot** (`cdc_slot`), grouping whole transactions into a commit-order **flush**:

```text
API socket open → Postgres WAL (`cdc_pub` / `cdc_slot`)
        │
        ▼
parse and normalize rows → buffer whole transaction → suppress cascade deletes
        │
        ▼
group complete transactions into a commit-order flush
        │
        ▼
persist activities, seq, and counters in one transaction
        │
        ▼
forward batched messages to API → acknowledge last transaction's LSN
```

Once a flush commits, CDC sends a monitor a named event for each newly recorded activity on its export list ([Named events](../cella/docs/OTEL.md#named-events)).

Oversized transactions are discarded without recording, logged in `sync_incidents`, and followed by a counter rebuild of the organizations they changed. When forwarding deletes of embedded products, CDC also strips their IDs from host rows.

Code layout: `cdc/src/` (service), `cdc/src/pipeline/` (stages), `cdc/src/constants.ts` (limits), `backend/src/lib/cdc-socket.ts` (API receiver). See [Sync engine](../cella/docs/SYNC_ENGINE.md) for SSE fan-out.

## Who wrote a change

The API starts each write transaction with a logical provenance message (actor, auth proof, request/trace ID, hashed IP) that CDC attaches to every activity; writes without provenance (migrations, scripts, retention jobs) record `source: none`. Sign-ins and rejected requests are recorded through messages outside transactions, so they survive rollbacks. Both kinds of message are trusted only within the `runtime_role` database boundary.

## Internal API socket

One WebSocket carries all changes (with full row payloads) from CDC to the API. Never expose it externally. The API restricts it to its internal interface, checks a shared secret, and keeps only the newest connection. Product changes in a message lost to an API crash are recovered on client catchup. The notifications and system role emails that message would have caused are never sent.

While the socket is closed CDC does not read, and the slot is not acknowledged, also when idle.

## Failure and recovery

No CDC failure blocks database writes or REST requests. Failures are handled at three tiers matching [Failure modes](../cella/docs/sync-engine/FAILURE_MODES.md): **normal path** (at-least-once delivery, idempotent persistence), **recovery** (replay from last acknowledged LSN after backoff), and **full reset** (rebuild sync counters from live tables). Transient issues report `degraded`; invalid setup or stuck failures report `unhealthy` and eventually drop the slot at the **WAL lag limit**.

### Replication and setup

| Failure | Normal path | Recovery | Full reset |
| --- | --- | --- | --- |
| Slot held by another CDC process (e.g. during deploy) | Wait until it lets go, without a failure (`subscribeWithReconnect`) | | |
| Subscription fails (connection refused, or manual slot predating publication) | | Log error and retry with backoff (`recordFailure`) | Manual slot: drop at WAL lag limit |
| Replication setup mismatch (publication, row filters, replica identity, `wal_level`, or role) | Pre-subscription check blocks startup (`checkReplicationSetup`) | Retry until fixed | Drop slot at WAL lag limit |
| Slot missing or invalidated by Postgres | | | Create new slot (`createReplicationSlot`) and rebuild counters (`runFullResets`) |
| CDC stops reading for a minute | | API pings flag `cdcAway` so clients fall back to stale-time refetches (`isCdcAway`) | |

### Flushes and messages

| Failure | Normal path | Recovery | Full reset |
| --- | --- | --- | --- |
| Flush fails (connection drop, lock/statement timeout, constraint error, lost API send) | | Stop client (`onFailed`) and replay from last ack after backoff (`subscribeWithReconnect`) | Still failing at WAL lag limit: drop slot (`findReplicationSlot`) and rebuild counters |
| Change cannot be processed (rejected or unparseable) | | Replay from last ack, stall, report `unhealthy` (`stuck`) | Drop slot at WAL lag limit |
| Transaction exceeds size limit or carries migration bulk-write marker | | | Discard without recording; rebuild the counters of the organizations it changed at commit and log incident (`TransactionBuffer`, `rebuildSyncCounters`) |
| API socket unreachable | Stop the subscription (`onAway`), wait for the socket (`whenConnected`) and read again from the last acknowledged LSN | In-flight send failure aborts flush and replays | |
| Duplicate change delivered | Activity ID derives from commit LSN; persistence is idempotent (`recordFlush`) | | |
| Embedded product deleted while hosts reference it | Strip deleted ID from hosts (`stripEmbeddingReferences`) | **Open finding:** skipped on channel cascade delete (`isCascadedDelete`), leaving external hosts with stale IDs | |
| API cannot parse a CDC message (e.g. during deploy) | | | Drop and log message (`cdcMessageSchema`); clients recover on next change or catchup |

### Sync counters and rebuilds

| Failure | Normal path | Recovery | Full reset |
| --- | --- | --- | --- |
| Sync counters drift (e.g. after `TRUNCATE` on a captured table) | | | Daily verify detects drift (`verifySyncCounters`) and rebuilds the organizations that differ (`rebuildSyncCounters`) |
| Clients hold cursors from before a rebuild | | | A higher **sync generation** of an organization closes its streams and triggers one-time client refetch (`noteGeneration`) |

## Verify and rebuild

- **Verify (`pnpm sync verify`):** Runs daily against live tables and rebuilds the organizations with a mismatch. One that does not finish is not repeated before the next night.
- **Rebuild (`pnpm sync rebuild`):** Replaces the counters of every organization between flushes and raises their sync generation. All clients then refetch once (even after a backup restore).

After a lost or dropped slot, gap changes get no activity rows or live events, but counts, sequence numbers, and client caches converge cleanly after the rebuild refetch.

## Operational constraints

- **New captured table / drafts:** Register in entity/resource table maps (and add `publishedAt` for drafts), then run `pnpm generate`.
- **`REPLICA IDENTITY FULL` is required:** Diffed fields and delete payloads rely on the old row image.
- **Large columns:** CDC drops `varchar` columns declared ≥ 10,000 long; API consumers must tolerate missing values.
- **Bulk writes and migrations:** Migrations write a marker to `sync_bulk_writes` first. Manual backfills must either do the same as table owner (`INSERT INTO sync_bulk_writes (label) VALUES ('<label>')`) or stay under CDC's transaction limit.
- **WAL disk usage:** Postgres retains unacknowledged WAL while CDC is down or waiting on the API ([Deployment](../cella/docs/DEPLOYMENT.md#overview)).
- **Database role & locks:** Requires `REPLICATION` + RLS bypass ([Database logins](../cella/docs/MULTI_TENANCY.md#database-logins)); server-side timeouts prevent stalled flushes from holding API write locks.

// review:reviewed by:flipvanhaaren (2026-12-12, fc009ca9)

import type { YjsDocKey } from 'shared';

const finishDelayMs = 5 * 60e3;

/** The relay's timings and limits. */
export const resourceLimits = {
  session: {
    /** Grace period after the last client leaves before the relay compacts the session's log and forgets the session. */
    finishDelayMs,
    /** Active-stamp interval, well inside the sweep's cutoff `finishDelayMs`: no sweep finds an open session orphaned. */
    activeStampMs: finishDelayMs / 5,
  },

  compaction: {
    /** Compaction's debounce after the last received update, capped by `maxWaitMs`. */
    debounceMs: 3000,
    /** Longest wait for compaction from the first update after the last compaction started: bounds how far viewers lag. */
    maxWaitMs: 10_000,
    /** First delay before an open session reposts a window the backend could not take; doubles per retry. */
    retryMs: 30_000,
    /** Longest wait between two retries: during a backend outage, one post per open session every 5 minutes. */
    retryMaxMs: 5 * 60e3,
  },

  logNotices: {
    /** Batches appends in one `pg_notify` statement: a notifying commit holds a cluster-wide lock through its WAL flush. */
    delayMs: 50,
  },

  socket: {
    /** The editor's client expects a frame this often; a socket whose ping is unanswered at the next ping is ended. */
    pingIntervalMs: 30_000,
    /** Charged bytes of sync frames one socket may hold waiting, counted as its tenant's part counts them; one more closes it (1011). */
    maxQueuedBytes: 4 * 1024 * 1024,
    /** Bytes a socket may hold unsent before the relay ends it: one that never reads would buffer every frame. */
    maxBufferedBytes: 8 * 1024 * 1024,
    /** How long a closing socket waits for its peer's close frame before it is destroyed and its buffers freed. */
    closeTimeoutMs: 5_000,
    /** A Renewal frame this soon after the socket's last accepted one is skipped unchecked: a replayed Yjs token buys no signature check. */
    renewalGapMs: 10_000,
  },

  /** What every tenant on this relay uses together: one tenant holds at most `tenantPartOf` of each. */
  relay: {
    /** Open editor sockets: as many as the API's stream takes subscribers per process. */
    maxSockets: 5000,
    /** Bytes of sync frames waiting in socket queues, each frame charged `queuedFrameOverheadBytes` beyond its own. */
    maxQueuedBytes: 64 * 1024 * 1024,
    /** A queue entry's own cost: a 4-byte frame takes memory per entry, not per byte. */
    queuedFrameOverheadBytes: 512,
    /** Bytes sent to sockets that have not left the process: charged at each send, released by its write callback. */
    maxUnsentBytes: 256 * 1024 * 1024,
  },

  /** Limits Postgres applies to every session of the relay's pool: a hung session frees its database connection. */
  database: { lockMs: 10_000, statementMs: 60_000, idleInTransactionMs: 30_000 },

  awareness: {
    /** Awareness frames a socket relays per second; between them the relay holds each client's latest state. */
    framesPerSecond: 2,
    /** y-websocket sends its own client alone; its larger frames re-send changes to other clients. */
    maxEntries: 8,
    /** Clients one socket may hold: its own, plus a few from its user's other sockets or from sockets that left. */
    maxClients: 4,
    /** Bytes of one awareness entry's state: an honest state (name, colour, cursor) takes about 0.3 to 1 KiB. */
    maxStateBytes: 4096,
  },
} as const;

/** A document's key in the relay's maps and log lines; with the tenant in it, no two tenants share a session. */
export function docKey({ tenantId, entityType, entityId }: YjsDocKey): string {
  return `${tenantId}:${entityType}:${entityId}`;
}

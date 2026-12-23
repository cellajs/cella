// review:reviewed by:flipvanhaaren (2026-12-12, fc009ca9)

import type { YjsDocKey } from 'shared';

const finishDelayMs = 5 * 60e3;

/** Timing intervals and resource limits for the Yjs relay. */
export const resourceLimits = {
  session: {
    /** Grace period after the last client disconnects before finalizing and dropping a session. */
    finishDelayMs,
    /** Heartbeat interval for active-session DB stamps, well below the `finishDelayMs` orphan cutoff. */
    activeStampMs: finishDelayMs / 5,
  },

  compaction: {
    /** Debounce delay after the last update, capped by `maxWaitMs`. */
    debounceMs: 3000,
    /** Maximum wait from first update before forcing compaction. */
    maxWaitMs: 10_000,
    /** Initial backoff delay before retrying a failed materialization; doubles on each retry. */
    retryMs: 30_000,
    /** Maximum backoff delay between compaction retries. */
    retryMaxMs: 5 * 60e3,
  },

  logNotices: {
    /** Batch delay for `pg_notify` to reduce cluster-wide notify lock contention during WAL flush. */
    delayMs: 50,
  },

  socket: {
    /** WebSocket ping interval; sockets that miss a pong by the next tick are terminated. */
    pingIntervalMs: 30_000,
    /** Max queued sync frame bytes per socket (including overhead); exceeding closes with 1011. */
    maxQueuedBytes: 4 * 1024 * 1024,
    /** Max WebSocket `bufferedAmount` per socket before force-termination. */
    maxBufferedBytes: 8 * 1024 * 1024,
    /** Grace timeout waiting for a peer's close frame before destroying the socket. */
    closeTimeoutMs: 5_000,
    /** Minimum interval between accepted Renewal frames to throttle repeated Yjs token verification. */
    renewalGapMs: 10_000,
  },

  /** Relay-wide capacity ceilings; each tenant is capped at `tenantPartOf` of each limit. */
  relay: {
    /** Max concurrent WebSocket connections per relay process. */
    maxSockets: 5000,
    /** Max total queued sync frame bytes across all sockets, including per-frame overhead. */
    maxQueuedBytes: 64 * 1024 * 1024,
    /** Fixed per-frame memory overhead charged to queue limits. */
    queuedFrameOverheadBytes: 512,
    /** Max total unsent outbound bytes across all sockets before evicting largest holders. */
    maxUnsentBytes: 256 * 1024 * 1024,
  },

  /** Per-session Postgres timeouts applied to pool connections. */
  database: { lockMs: 10_000, statementMs: 60_000, idleInTransactionMs: 30_000 },

  awareness: {
    /** Max outbound awareness frames per second per socket; intermediate updates coalesce. */
    framesPerSecond: 2,
    /** Max awareness entries accepted in a single frame. */
    maxEntries: 8,
    /** Max distinct awareness client ids one socket may own simultaneously. */
    maxClients: 4,
    /** Max UTF-8 byte length of a single awareness entry state JSON. */
    maxStateBytes: 4096,
  },
} as const;

/** Returns the organization-scoped document key used in relay maps and logs. */
export function docKey({ organizationId, entityType, entityId }: YjsDocKey): string {
  return `${organizationId}:${entityType}:${entityId}`;
}

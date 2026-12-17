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
    /** Sync messages a socket may queue while it is still being authorized. */
    pendingQueueCap: 100,
    /** Bytes a socket may hold unsent before the relay closes it (1013): one that never reads would buffer every frame. */
    maxBufferedBytes: 8 * 1024 * 1024,
  },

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

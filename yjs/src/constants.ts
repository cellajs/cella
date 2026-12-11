// review status:unreviewed

import type { YjsDocKey } from 'shared';

/** Grace period after the last client leaves before the relay compacts the session's log and forgets the session. */
export const yjsFinishDelayMs = 5 * 60 * 1000;
/** Live-stamp interval, well inside the sweep's cutoff `yjsFinishDelayMs`: no sweep finds a live session orphaned. */
export const yjsLiveStampMs = yjsFinishDelayMs / 5;
/** Compaction's debounce after the last received update, capped by `yjsCompactMaxWaitMs`. */
export const yjsCompactDebounceMs = 3000;
/** Longest wait for compaction from the first update after the last compaction started: bounds how far viewers lag. */
export const yjsCompactMaxWaitMs = 10_000;
/** First delay before a live session reposts a window the backend could not take; doubles per retry. */
export const yjsCompactRetryMs = 30_000;
/** Longest wait between two retries: during a backend outage, one post per live session every 5 minutes. */
export const yjsCompactRetryMaxMs = 5 * 60 * 1000;
/** Batches appends in one `pg_notify` statement: a notifying commit holds a cluster-wide lock through its WAL flush. */
export const yjsLogNoticeDelayMs = 50;
/** The editor's client expects a frame this often; a socket whose ping is unanswered at the next ping is ended. */
export const yjsPingIntervalMs = 30_000;
/** Sync messages a socket may queue while it is still being authorized. */
export const yjsPendingQueueCap = 100;
/** Awareness frames a socket relays per second; between them the relay holds each client's latest state. */
export const yjsAwarenessRateLimit = 2;
/** y-websocket sends its own client alone; its larger frames re-send changes to other clients. */
export const yjsAwarenessMaxEntries = 8;
/** Clients one socket may hold: its own, plus a few from its user's other sockets or from sockets that left. */
export const yjsAwarenessMaxClients = 4;
/** Bytes a socket may hold unsent before the relay closes it (1013): one that never reads would buffer every frame. */
export const yjsMaxBufferedBytes = 8 * 1024 * 1024;
/** Bytes of one awareness entry's state: an honest state (name, colour, cursor) takes about 0.3 to 1 KiB. */
export const yjsAwarenessMaxStateBytes = 4096;

/** A document's key in the relay's maps and log lines; with the tenant in it, no two tenants share a session. */
export function docKey({ tenantId, entityType, entityId }: YjsDocKey): string {
  return `${tenantId}:${entityType}:${entityId}`;
}

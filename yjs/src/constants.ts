import type { YjsDocKey } from 'shared';

/** Grace period after the last client leaves before the session finishes: its log compacted and the session forgotten. */
export const yjsFinishDelayMs = 5 * 60 * 1000;
/**
 * How often a session stamps its row live: well inside yjsFinishDelayMs, the sweep's cutoff, so no relay's sweep takes
 * a live session for an orphan.
 */
export const yjsLiveStampMs = yjsFinishDelayMs / 5;
/** Debounces compaction (merge the log into the base state and materialize) after the last received update, up to yjsCompactMaxWaitMs. */
export const yjsCompactDebounceMs = 3000;
/**
 * Longest wait for compaction after the first update since the last compaction started, however often later updates
 * restart the debounce: bounds how far non-editing viewers fall behind, and the log, while someone types without pause.
 */
export const yjsCompactMaxWaitMs = 10_000;
/** First wait before a live session posts again a window the backend could not take; each retry doubles it, up to yjsCompactRetryMaxMs. */
export const yjsCompactRetryMs = 30_000;
/** Longest wait between two retries: during a backend outage, one post per live session every 5 minutes. */
export const yjsCompactRetryMaxMs = 5 * 60 * 1000;
/**
 * How long a relay collects its committed appends before it announces them, one notice per document in one statement.
 * A notifying commit holds a cluster-wide lock through its WAL flush, so one per keystroke serialized every append and
 * the relay fell behind its typists under load; at most twenty a second per relay leave the lock idle. Other relays'
 * sockets wait this much longer for the rows.
 */
export const yjsLogNoticeDelayMs = 50;
/**
 * How often the relay pings each socket. One that answered no ping by the next is ended, so a peer that vanished without
 * closing leaves its session within two intervals, long before its token expires. As often as the editor's own client
 * expects a frame from the relay.
 */
export const yjsPingIntervalMs = 30_000;
/** Sync messages a socket may queue while its entity access is still being verified. */
export const yjsPendingQueueCap = 100;
/** Awareness frames a socket relays per second. What it sends in between is held, the latest state per client, and relayed when the window ends. */
export const yjsAwarenessRateLimit = 2;
/** Entries one awareness frame may carry: y-websocket announces its own client alone, and its larger frames re-send changes to other clients. */
export const yjsAwarenessMaxEntries = 8;
/** Awareness clients one socket may hold: its own, plus a few that another socket of its user held or whose socket left. */
export const yjsAwarenessMaxClients = 4;
/** Bytes a socket may hold unsent before the relay closes it (1013): one that never reads would buffer every frame. */
export const yjsMaxBufferedBytes = 8 * 1024 * 1024;
/** Bytes of one awareness entry's state: an honest one is a name (at most maxLength.field characters), a `#rrggbb` colour and a cursor, about 0.3 to 1 KiB. */
export const yjsAwarenessMaxStateBytes = 4096;

/** A document's key in the relay's maps and log lines: tenant, type and id, so no two tenants share a session. */
export function docKey({ tenantId, entityType, entityId }: YjsDocKey): string {
  return `${tenantId}:${entityType}:${entityId}`;
}

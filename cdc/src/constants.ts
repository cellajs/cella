// review:unreviewed

import { appConfig } from 'shared';

/** Publication CDC reads, created over captured tables by the CDC migration. */
export const cdcPublicationName = 'cdc_pub';

/** Replication slot CDC reads unless `CDC_SLOT_NAME` specifies another. */
export const defaultCdcSlotName = 'cdc_slot';

/** Limits and timings for replication, retries, sync counters, buffers, and health. */
export const resourceLimits = {
  replication: {
    /** Interval to re-send the acknowledged LSN, well inside Postgres's 60s `wal_sender_timeout`. */
    statusIntervalMs: 10_000,
  },

  /** Backoff delays after a failed flush or subscription. */
  readAgain: {
    /** Delay per consecutive failure (last entry repeats); starts short for fast deploy handoff. */
    delaysMs: [500, 2000, 5000, 15_000, 30_000],
  },

  /** Sync counter verification and rebuild timings. */
  syncCounters: {
    /** Statement timeout for a rebuild recount across all counted tables. */
    countTimeoutMs: 10 * 60e3,
    /** Timeout for a verify recount and its wait for the stream to pass the snapshot. */
    verifyTimeoutMs: 30 * 60e3,
    /** Longest list of organizations a rebuild counts by id: past it every organization is rebuilt. */
    maxListedOrganizations: 100,
    verifyHourUtc: 3,
    /** Poll interval for requested verify or rebuild operations. */
    requestPollMs: 5000,
  },

  /** Session timeouts of CDC's database connections; a recount has a statement timeout of its own (`syncCounters`). */
  database: { lockMs: 10_000, statementMs: 60_000, idleInTransactionMs: 30_000 },

  buffers: {
    /** Minimum interval between flush starts unless `flushBatchSize` is reached. */
    flushWindowMs: 50,
    /** Pending change count that triggers an immediate flush and applies backpressure. */
    flushBatchSize: 100,
    /** Max buffered changes per source transaction (~2 KB each); larger transactions discard and trigger a rebuild. */
    maxTransactionChanges: 100_000,
  },

  health: {
    /** Unhealthy threshold while the API is unreachable. */
    apiAwayUnhealthyMs: 5 * 60e3,
    /** Unhealthy threshold for consecutive failures without progress. */
    stuckUnhealthyMs: 10 * 60e3,
    /** Replication slot lag threshold for degraded health. */
    walLagDegradedBytes: 50 * 1024 * 1024,
    /** Replication slot lag threshold for unhealthy status and dropping the slot on next subscribe. */
    walLagUnhealthyBytes: appConfig.maxReplicationLagBytes,
  },
} as const;

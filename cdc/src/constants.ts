// review status:unreviewed

import process from 'node:process';
import { defaultCdcSlotName } from 'shared/sync/replication';

/** The publication CDC reads, built over the tracked tables by the CDC migration. */
export const cdcPublicationName = 'cdc_pub';

/** CDC's replication slot; tests set `CDC_SLOT_NAME` to read a slot of their own. */
// biome-ignore lint/style/noProcessEnv: constants must stay import-safe; pulling in the env module here would run its validation on every import
export const cdcSlotName = process.env.CDC_SLOT_NAME ?? defaultCdcSlotName;

/** The limits and timings of reading, recording, the books and health. */
export const resourceLimits = {
  /** The replication connection. */
  runtime: {
    /** How often the acknowledged position is sent again: well inside Postgres's `wal_sender_timeout` of a minute. */
    statusIntervalMs: 10_000,
  },

  /** Reading again after a failed flush or subscription. */
  readAgain: {
    /**
     * The wait before each read after a failure, by failures in a row; the last one repeats.
     * The first is short: a deploy hands the slot over within a second.
     */
    delaysMs: [500, 2000, 5000, 15_000, 30_000],
  },

  /** Checking the books against the tables, and rebuilding them when they are wrong or lost. */
  books: {
    /** Statement timeout of a rebuild's recount, which reads every counted table once while the flushes wait. */
    countTimeoutMs: 10 * 60e3,
    /** Bounds every statement of a verify's recount and its wait for the stream to pass its snapshot. */
    verifyTimeoutMs: 5 * 60e3,
    /** Wait before a verify without an answer runs again: a recount that cannot finish never runs back to back. */
    verifyRetryMs: 10 * 60e3,
    /** Hour of the daily verify. */
    verifyHourUtc: 3,
    /** How often CDC polls for a requested verify or rebuild. */
    requestPollMs: 5000,
  },

  /** Limits Postgres applies to every session of CDC's pool. */
  database: { lockMs: 10_000, statementMs: 60_000, idleInTransactionMs: 30_000 },

  buffers: {
    /** The shortest time between the starts of two flushes, unless `flushBatchSize` changes are pending. */
    flushWindowMs: 50,
    /** A flush starts at once when this many changes are pending, and the stream is held until they are flushed. */
    flushBatchSize: 100,
    /**
     * The most changes of a source transaction CDC holds, buffering it whole until its commit at about 2 KB a change.
     * A larger one is discarded where it passes this, and the books are rebuilt at its commit.
     */
    maxTransactionChanges: 100_000,
  },

  health: {
    /** CDC reports unhealthy once the API is away this long: an outage of sync, not a restart. */
    apiAwayUnhealthyMs: 5 * 60e3,
    /** CDC reports unhealthy once it has read again this long without getting past a failure of any kind. */
    stuckUnhealthyMs: 10 * 60e3,
    /** Slot lag from which CDC reports degraded: it is behind, and the WAL still holds everything. */
    walLagDegradedBytes: 50 * 1024 * 1024,
    walLagWarnBytes: 1 * 1024 * 1024 * 1024,
    /**
     * Slot lag from which CDC reports unhealthy, and drops its slot once also stuck for `stuckUnhealthyMs`.
     * Far below the database volume (`general.database` in `cella/infra/description.yml`).
     */
    walLagUnhealthyBytes: 2 * 1024 * 1024 * 1024,
  },
} as const;

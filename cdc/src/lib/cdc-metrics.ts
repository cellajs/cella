// review:unreviewed

import { sql } from 'drizzle-orm';
import { resourceLimits } from '../constants';
import { env } from '../env';
import { cdcDb } from './db';
import { log } from './pino';

const bucketMs = 10_000;
/** Buckets in the rolling window: a minute. */
const bucketCount = 6;
const lagPollMs = 10_000;

const { walLagWarnBytes, walLagUnhealthyBytes } = resourceLimits.health;

interface Bucket {
  startMs: number;
  changeCount: number;
  processingDurations: number[];
  flushSizes: number[];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

class Metrics {
  /** WAL bytes behind the slot's acknowledged position (null until first poll). */
  lagBytes: number | null = null;
  /** Whether PostgreSQL reports the replication slot as active (null until first poll). */
  slotActive: boolean | null = null;
  /** pg_replication_slots.wal_status: 'reserved', 'extended', 'unreserved' or 'lost'; null until the first poll. */
  slotStatus: string | null = null;
  /** Logical messages from the API dropped since the process started: unparsable or out of place. */
  droppedMessages = 0;
  private readonly buckets: Bucket[] = [];
  private lagInterval: ReturnType<typeof setInterval> | null = null;
  private hasWarned = false;
  private hasGoneUnhealthy = false;

  private currentBucket(): Bucket {
    const now = Date.now();
    const last = this.buckets[this.buckets.length - 1];
    if (last && now - last.startMs < bucketMs) return last;

    const bucket: Bucket = { startMs: now, changeCount: 0, processingDurations: [], flushSizes: [] };
    this.buckets.push(bucket);
    while (this.buckets.length > bucketCount) this.buckets.shift();
    return bucket;
  }

  countFlush(changeCount: number, durationMs: number): void {
    const bucket = this.currentBucket();
    bucket.changeCount += changeCount;
    bucket.processingDurations.push(durationMs);
    bucket.flushSizes.push(changeCount);
  }

  getSnapshot(): MetricsSnapshot {
    const allProcessing: number[] = [];
    const allFlushSizes: number[] = [];
    let totalChanges = 0;
    let windowMs = 0;

    const cutoff = Date.now() - bucketCount * bucketMs;
    for (const bucket of this.buckets) {
      if (bucket.startMs < cutoff) continue;
      totalChanges += bucket.changeCount;
      allProcessing.push(...bucket.processingDurations);
      allFlushSizes.push(...bucket.flushSizes);
      windowMs = Math.max(windowMs, Date.now() - bucket.startMs);
    }

    const sortedProc = allProcessing.slice().sort((a, b) => a - b);
    const sortedFlushSizes = allFlushSizes.slice().sort((a, b) => a - b);
    const windowSec = Math.max(1, windowMs / 1000);

    const avgFlushSize = sortedFlushSizes.length
      ? Math.round((sortedFlushSizes.reduce((sum, size) => sum + size, 0) / sortedFlushSizes.length) * 10) / 10
      : 0;

    return {
      windowSeconds: Math.round(windowSec),
      changesRecorded: totalChanges,
      throughput: Math.round((totalChanges / windowSec) * 10) / 10,
      processingLatency: {
        avg: sortedProc.length ? Math.round((sortedProc.reduce((sum, duration) => sum + duration, 0) / sortedProc.length) * 10) / 10 : 0,
        p50: Math.round(percentile(sortedProc, 50) * 10) / 10,
        p95: Math.round(percentile(sortedProc, 95) * 10) / 10,
        p99: Math.round(percentile(sortedProc, 99) * 10) / 10,
      },
      flushSize: {
        avg: avgFlushSize,
        max: sortedFlushSizes.length ? sortedFlushSizes[sortedFlushSizes.length - 1] : 0,
      },
      droppedMessages: this.droppedMessages,
    };
  }

  startLagPolling(): void {
    if (this.lagInterval) return;
    void this.pollLag();
    this.lagInterval = setInterval(() => void this.pollLag(), lagPollMs);
    this.lagInterval.unref?.();
  }

  stop(): void {
    if (this.lagInterval) clearInterval(this.lagInterval);
    this.lagInterval = null;
  }

  /** Logs once per threshold crossing: health reports the lag itself in every report. */
  private logLagThresholds(lagBytes: number): void {
    if (lagBytes < walLagWarnBytes) {
      this.hasWarned = false;
      this.hasGoneUnhealthy = false;
      return;
    }

    if (!this.hasWarned) {
      this.hasWarned = true;
      log.warn('Slot lag is high: CDC is far behind', { lagBytes, warnThreshold: walLagWarnBytes, unhealthyThreshold: walLagUnhealthyBytes });
    }

    if (lagBytes >= walLagUnhealthyBytes && !this.hasGoneUnhealthy) {
      this.hasGoneUnhealthy = true;
      log.error('Slot lag passed its limit: CDC reports unhealthy', { lagBytes, unhealthyThreshold: walLagUnhealthyBytes });
    }
  }

  async pollLag(): Promise<void> {
    try {
      const result = await cdcDb.execute<{ lag_bytes: string; active: boolean; wal_status: string }>(
        sql`SELECT active, wal_status, pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)::text AS lag_bytes
            FROM pg_replication_slots
            WHERE slot_name = ${env.CDC_SLOT_NAME}`,
      );
      const row = result.rows[0];
      if (row) {
        this.lagBytes = Number(row.lag_bytes);
        this.slotActive = row.active;
        this.slotStatus = row.wal_status;
        this.logLagThresholds(this.lagBytes);
      } else {
        this.lagBytes = null;
        this.slotActive = false;
        this.slotStatus = null;
        this.hasWarned = false;
        this.hasGoneUnhealthy = false;
      }
    } catch {
      // Not critical: the next poll reads it.
    }
  }
}

/** CDC's last minute of flushes; the bench reads `throughput` and `processingLatency.p95`. */
export interface MetricsSnapshot {
  windowSeconds: number;
  changesRecorded: number;
  throughput: number;
  processingLatency: { avg: number; p50: number; p95: number; p99: number };
  flushSize: { avg: number; max: number };
  /** Since the process started, not in the window. */
  droppedMessages: number;
}

/** CDC's rolling minute of flushes and the last poll of its replication slot. */
export const metrics = new Metrics();

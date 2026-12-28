// review:unreviewed

import { sql } from 'drizzle-orm';
import { resourceLimits } from '../constants';
import { env } from '../env';
import { cdcDb } from './db';
import { log } from './pino';

const lagPollMs = 10_000;

const { walLagUnhealthyBytes } = resourceLimits.health;

class Metrics {
  /** WAL bytes behind the slot's acknowledged LSN (null until first poll). */
  lagBytes: number | null = null;
  /** `pg_replication_slots.wal_status`: 'reserved', 'extended', 'unreserved', or 'lost' (null until first poll). */
  slotStatus: string | null = null;
  private lagInterval: ReturnType<typeof setInterval> | null = null;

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

  async pollLag(): Promise<void> {
    try {
      const result = await cdcDb.execute<{ lag_bytes: string; wal_status: string }>(
        sql`SELECT wal_status, pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)::text AS lag_bytes
            FROM pg_replication_slots
            WHERE slot_name = ${env.CDC_SLOT_NAME}`,
      );
      const slot = result.rows.at(0);
      const previousLagBytes = this.lagBytes ?? 0;
      this.lagBytes = slot ? Number(slot.lag_bytes) : null;
      this.slotStatus = slot ? slot.wal_status : null;
      if (this.lagBytes !== null && this.lagBytes >= walLagUnhealthyBytes && previousLagBytes < walLagUnhealthyBytes) {
        log.error('Slot lag passed its limit: CDC reports unhealthy', { lagBytes: this.lagBytes, unhealthyThreshold: walLagUnhealthyBytes });
      }
    } catch {
      // Non-critical: next poll retries.
    }
  }
}

/** Latest polled cdcMetrics for CDC's replication slot. */
export const cdcMetrics = new Metrics();

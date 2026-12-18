// review:unreviewed

import { sql } from 'drizzle-orm';
import { resourceLimits } from '../constants';
import { env } from '../env';
import { cdcDb } from './db';
import { log } from './pino';

const lagPollMs = 10_000;

const { walLagWarnBytes, walLagUnhealthyBytes } = resourceLimits.health;

class Metrics {
  /** WAL bytes behind the slot's acknowledged position (null until first poll). */
  lagBytes: number | null = null;
  /** Whether PostgreSQL reports the replication slot as active (null until first poll). */
  slotActive: boolean | null = null;
  /** pg_replication_slots.wal_status: 'reserved', 'extended', 'unreserved' or 'lost'; null until the first poll. */
  slotStatus: string | null = null;
  private lagInterval: ReturnType<typeof setInterval> | null = null;
  private hasWarned = false;
  private hasGoneUnhealthy = false;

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

/** The last poll of CDC's replication slot. */
export const metrics = new Metrics();

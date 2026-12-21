// review:unreviewed

import type { LogicalReplicationService } from 'pg-logical-replication';
import { getIsoDate } from '#/utils/iso-date';
import { resourceLimits } from '../constants';

const { delaysMs } = resourceLimits.readAgain;
const { stuckUnhealthyMs } = resourceLimits.health;

/** Active replication failure state (type alias required for index-signature compatibility in health details). */
// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which the report's record asks for
export type ReplicationFailure = {
  /** LSN of the first change in the failed flush, or null if subscription failed before any flush. */
  position: string | null;
  /** ISO timestamp of the first failure at this position. */
  since: string;
  error: string;
};

class ReplicationStateManager {
  subscribed = false;
  client: LogicalReplicationService | null = null;
  /** Shutdown flag that exits the reconnect loop once the active subscription ends. */
  stopping = false;

  /** Last LSN acknowledged to the slot; repeated by the status timer during long flushes. */
  lastAckedLsn: string | null = null;
  /** LSN of the latest WAL keepalive; all prior commits have been streamed. */
  lastKeepaliveLsn: string | null = null;

  /** Sync counter generation from `sync_state` (undefined until loaded); reported to the API. */
  generation: number | undefined = undefined;
  /** Setup validation errors; non-empty prevents subscribing. */
  setupProblems: string[] = [];

  failure: ReplicationFailure | null = null;
  /** Consecutive flush or subscription failures since last progress. */
  private failuresInARow = 0;

  /** Elapsed ms since the last source transaction commit (null until first transaction). */
  lagMs: number | null = null;
  /** Timestamp of the last kept change (null until first change). */
  lastChangeAt: Date | null = null;

  /** True when failing longer than `stuckUnhealthyMs`. */
  get stuck(): boolean {
    return this.failure !== null && Date.now() - Date.parse(this.failure.since) > stuckUnhealthyMs;
  }

  /** Records a flush or subscription failure, preserving `since` while stuck at the same LSN. */
  recordFailure(position: string | null, error: unknown): void {
    this.failuresInARow += 1;
    const since = this.failure?.position === position ? this.failure.since : getIsoDate();
    this.failure = { position, since, error: error instanceof Error ? error.message : String(error) };
  }

  /** Clears failure state after an acknowledged LSN or a slot rebuild. */
  clearFailure(): void {
    this.failure = null;
    this.failuresInARow = 0;
  }

  get readAgainDelayMs(): number {
    return delaysMs[Math.min(Math.max(this.failuresInARow, 1), delaysMs.length) - 1];
  }

  /** Resets all fields to initial state for tests. */
  reset(): void {
    Object.assign(this, new ReplicationStateManager());
  }
}

/** Shared runtime state for the CDC replication loop. */
export const replicationState = new ReplicationStateManager();

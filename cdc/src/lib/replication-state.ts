// review:unreviewed

import type { LogicalReplicationService } from 'pg-logical-replication';
import { getIsoDate } from '#/utils/iso-date';
import { resourceLimits } from '../constants';

const { delaysMs } = resourceLimits.readAgain;
const { stuckUnhealthyMs } = resourceLimits.health;

/** The failure CDC reads the stream again from; a type alias because the health report's record rejects an interface. */
// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which the report's record asks for
export type ReplicationFailure = {
  /** The first change of the flush that failed; null when no subscription could start and no flush failed before. */
  position: string | null;
  /** When the first failure at this position happened: the start of the time without progress. */
  since: string;
  /** The message of the last failure. */
  error: string;
};

class ReplicationStateManager {
  /** True while the loop holds a subscription. */
  subscribed = false;
  /** The replication client of the subscription the loop holds or held last. */
  client: LogicalReplicationService | null = null;
  /** Set at shutdown: the subscription loop ends with the subscription it holds. */
  stopping = false;

  /** Last position acknowledged to the slot; the status timer repeats it while a flush holds the stream. */
  lastAckedLsn: string | null = null;
  /** Position of the latest keepalive: everything committed before it was already streamed to this CDC process. */
  lastKeepaliveLsn: string | null = null;

  /** Generation of the books, from `sync_state`; the API tells clients when it moves. */
  generation = 1;
  /** What the last setup check found wrong; while it is not empty CDC does not read. */
  setupProblems: string[] = [];

  /** Null once CDC got past the failure. */
  failure: ReplicationFailure | null = null;
  /** Failed flushes and subscriptions since CDC last got past a failure. */
  private failuresInARow = 0;

  /** Time since the commit of the last source transaction CDC read; null before the first one. */
  lagMs: number | null = null;
  /** When CDC last read a change it keeps; null before the first one. */
  lastChangeAt: Date | null = null;

  /** When stuck, health reports CDC unhealthy and WAL is kept until the slot is dropped at the WAL bound. */
  get stuck(): boolean {
    return this.failure !== null && Date.now() - Date.parse(this.failure.since) > stuckUnhealthyMs;
  }

  /** Records a failed flush, or a failed subscription at the position of the failure CDC reads again from. */
  recordFailure(position: string | null, error: unknown): void {
    this.failuresInARow += 1;
    const since = this.failure?.position === position ? this.failure.since : getIsoDate();
    this.failure = { position, since, error: error instanceof Error ? error.message : String(error) };
  }

  /** An acknowledged position, or a rebuild of the books for a new slot, ends the failure. */
  clearFailure(): void {
    this.failure = null;
    this.failuresInARow = 0;
  }

  get readAgainDelayMs(): number {
    return delaysMs[Math.min(Math.max(this.failuresInARow, 1), delaysMs.length) - 1];
  }

  /** For tests: every field as a CDC process that just started holds it. */
  reset(): void {
    Object.assign(this, new ReplicationStateManager());
  }
}

/** What CDC knows about its own reading, in one object every reader shares. */
export const replicationState = new ReplicationStateManager();

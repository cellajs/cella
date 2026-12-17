// review:unreviewed

import { getTableName } from 'drizzle-orm';
import type { Pgoutput } from 'pg-logical-replication';
import { isChannel } from 'shared';
import type { WriteProvenance } from '#/modules/activities/activity-messages';
import { entityCountPrefix } from '#/modules/entities/counter-keys';
import { resourceLimits } from '../constants';
import type { CdcActivity, ParseMessageResult } from '../pipeline/parse-message';
import type { CounterDeltas, PendingChange } from '../types';
import { channelIdColumnKeys } from '../utils/channel-columns';
import { commitTimeMs } from '../utils/commit-time';
import { getCountDeltas } from '../utils/count-deltas';
import { mergeDelta } from '../utils/plan-flush-deltas';
import { log } from './pino';

/** What the COMMIT of a discarded transaction reports. */
export interface DiscardedTransaction {
  /** The bulk write row's label, or `oversized` for a transaction past the limit. */
  label: string;
  xid: number;
  /** Its captured changes per table, those before the discard included. */
  changes: Record<string, number>;
  /** When it committed: its changes got no activity. */
  committedAt: string;
}

/** What a BEGIN tells of its source transaction. */
interface OpenTransaction {
  xid: number;
  /** Commit position: with a change's index it is the change's identity. */
  commitLsn: string;
  /** Activities take it as `createdAt`, part of their key: a change delivered twice is recorded once. */
  commitTime: string;
  /** From the transaction's provenance message. */
  provenance: WriteProvenance | null;
}

/** The provenance's actor, when set, wins over the row's writer column. */
function applyProvenance(activity: CdcActivity, { actorId, ...recorded }: WriteProvenance): void {
  Object.assign(activity, { ...recorded, actorId: actorId ?? activity.actorId } satisfies Partial<CdcActivity>);
}

/**
 * Buffers the changes of one source transaction and suppresses deletes cascaded from a deleted channel.
 * A transaction leaves the buffer whole at its COMMIT: a part of one is never handed on.
 */
export class TransactionBuffer {
  /** The source transaction being buffered; null between two. */
  private transaction: OpenTransaction | null = null;
  /** Kept changes; each takes `commitEndLsn` at the COMMIT. */
  private keptChanges: Omit<PendingChange, 'commitEndLsn'>[] = [];

  private readonly deletedChannelIds = new Set<string>();

  private suppressedCount = 0;

  /** Changes of the current transaction per table, kept or suppressed. */
  private readonly tableCounts = new Map<string, number>();

  /** What the suppressed deletes take off the row counts, per channel key. */
  private cascadeCounts: CounterDeltas = new Map();

  /** Set while the current transaction is discarded. */
  private discarded: DiscardedTransaction | null = null;

  private readonly onKeptChanges: (changes: PendingChange[]) => Promise<void>;

  private readonly maxChanges: number;

  constructor(
    onKeptChanges: (changes: PendingChange[]) => Promise<void>,
    { maxChanges = resourceLimits.buffers.maxTransactionChanges }: { maxChanges?: number } = {},
  ) {
    this.onKeptChanges = onKeptChanges;
    this.maxChanges = maxChanges;
  }

  /**
   * Opens a source transaction.
   * @returns When it committed, in Unix milliseconds.
   */
  onBegin(msg: Pgoutput.MessageBegin): number {
    // The replication client reads position 0/0 as null, and no commit lies there.
    if (msg.commitLsn === null) throw new Error(`BEGIN of transaction ${msg.xid} carries no commit position`);
    const committedAt = commitTimeMs(msg);
    this.transaction = { xid: msg.xid, commitLsn: msg.commitLsn, commitTime: new Date(committedAt).toISOString(), provenance: null };
    return committedAt;
  }

  /** Suppresses cascaded child deletes inline once the parent channel entity delete has been seen. */
  async onChange(lsn: string, result: ParseMessageResult, index: number): Promise<void> {
    const { transaction } = this;
    if (!transaction) throw new Error(`The change at ${lsn} arrived outside a transaction`);
    const table = getTableName(result.tableMeta.table);
    this.tableCounts.set(table, (this.tableCounts.get(table) ?? 0) + 1);

    const { activity } = result;
    activity.createdAt = transaction.commitTime;

    if (activity.action === 'delete' && activity.entityType && isChannel(activity.entityType) && activity.subjectId) {
      this.deletedChannelIds.add(activity.subjectId);
    }

    if (this.isCascadedDelete(result)) {
      this.countCascadedDelete(result);
      this.suppressedCount++;
      return;
    }

    this.keptChanges.push({ lsn, commitLsn: transaction.commitLsn, index, xid: transaction.xid, result });

    // The transaction is held whole until its commit: past the limit it would exhaust the process's memory.
    if (this.keptChanges.length > this.maxChanges) {
      log.error('Transaction holds more changes than CDC buffers: it is discarded and the books rebuilt at its commit', {
        xid: transaction.xid,
        maxChanges: this.maxChanges,
      });
      this.discard('oversized');
    }
  }

  /** Drops what the open transaction held; every change until its COMMIT is only counted. */
  discard(label: string): void {
    const { transaction } = this;
    if (!transaction) throw new Error(`The bulk write ${label} was declared outside a transaction`);
    if (this.discarded) return;
    this.discarded = { label, xid: transaction.xid, changes: Object.fromEntries(this.tableCounts), committedAt: transaction.commitTime };
    this.keptChanges = [];
    this.deletedChannelIds.clear();
    this.cascadeCounts = new Map();
  }

  /** The last provenance wins: a nested write sends the same body again. */
  setProvenance(provenance: WriteProvenance): void {
    if (!this.transaction) throw new Error('A provenance message arrived outside a transaction');
    this.transaction.provenance = provenance;
  }

  /** Whether the open transaction is discarded: its changes are counted, not parsed or kept. */
  get isDiscarding(): boolean {
    return this.discarded !== null;
  }

  onDiscardedChange(table: string): void {
    if (!this.discarded) throw new Error('No transaction is being discarded');
    this.discarded.changes[table] = (this.discarded.changes[table] ?? 0) + 1;
  }

  /**
   * Hands on the kept changes; a second pass catches child deletes that preceded their parent.
   * @param commitEndLsn - The commit record's end, from the COMMIT: the position a flush of these changes acknowledges.
   * @returns What a discarded transaction had, for the rebuild that replaces its flush; null when it was handed on.
   */
  async onCommit(commitEndLsn: string | null): Promise<DiscardedTransaction | null> {
    if (commitEndLsn === null) throw new Error('COMMIT carries no end position');
    const { discarded } = this;
    if (discarded) {
      this.reset();
      return discarded;
    }
    // Children that preceded their parent delete in WAL order; the parent-first case is already gone.
    const kept: PendingChange[] = [];
    for (const change of this.keptChanges) {
      if (this.isCascadedDelete(change.result)) this.countCascadedDelete(change.result);
      else kept.push({ ...change, commitEndLsn });
    }
    const suppressedCount = this.suppressedCount + this.keptChanges.length - kept.length;
    if (suppressedCount > 0) {
      log.info('Suppressed cascaded deletes', { suppressedCount, keptCount: kept.length, deletedChannelIds: [...this.deletedChannelIds] });
    }
    this.attachCascadeCounts(kept);
    const provenance = this.transaction?.provenance;
    if (provenance) for (const { result } of kept) applyProvenance(result.activity, provenance);
    this.reset();

    if (kept.length > 0) await this.onKeptChanges(kept);
    return null;
  }

  get isBuffering(): boolean {
    return this.transaction !== null;
  }

  /** Forgets the transaction being buffered: the replication stream starts over and delivers it again. */
  reset(): void {
    this.transaction = null;
    this.keptChanges = [];
    this.deletedChannelIds.clear();
    this.suppressedCount = 0;
    this.tableCounts.clear();
    this.cascadeCounts = new Map();
    this.discarded = null;
  }

  /** Sums what a suppressed delete takes off the row counts; only numbers per channel are kept, never the row. */
  private countCascadedDelete({ tableMeta, activity, rowData, oldRowData }: ParseMessageResult): void {
    for (const { channelKey, deltas } of getCountDeltas(tableMeta, activity, rowData, oldRowData ?? null)) {
      const counts = Object.fromEntries(Object.entries(deltas).filter(([key]) => key.startsWith(entityCountPrefix)));
      if (Object.keys(counts).length > 0) mergeDelta(this.cascadeCounts, channelKey, counts);
    }
  }

  /** Hands the counts to the first kept channel delete, minus counts on channels this transaction deleted. */
  private attachCascadeCounts(kept: PendingChange[]): void {
    for (const channelId of this.deletedChannelIds) this.cascadeCounts.delete(channelId);
    if (this.cascadeCounts.size === 0) return;
    const carrier = kept.find(({ result: { activity } }) => activity.action === 'delete' && activity.entityType && isChannel(activity.entityType));
    if (carrier) carrier.cascadeCounts = this.cascadeCounts;
  }

  /** Whether a change deletes a row under a channel this transaction deleted. */
  private isCascadedDelete({ activity }: ParseMessageResult): boolean {
    if (this.deletedChannelIds.size === 0 || activity.action !== 'delete') return false;

    if (activity.entityType && isChannel(activity.entityType)) return false;

    for (const idColumn of channelIdColumnKeys) {
      const value = activity[idColumn];
      if (typeof value === 'string' && this.deletedChannelIds.has(value)) {
        return true;
      }
    }

    return false;
  }
}

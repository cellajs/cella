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

/** Summary emitted on COMMIT for a discarded bulk or oversized transaction. */
export interface DiscardedTransaction {
  /** Bulk write label, or `oversized` when `maxChanges` was exceeded. */
  label: string;
  xid: number;
  /** Captured change counts per table, including changes before discard. */
  changes: Record<string, number>;
  /** ISO commit timestamp of the discarded transaction. */
  committedAt: string;
}

/** Metadata for the open source transaction from its BEGIN message. */
interface OpenTransaction {
  xid: number;
  /** Commit LSN; combined with change index to form deterministic activity ids. */
  commitLsn: string;
  /** ISO commit time used as activity `createdAt` for idempotent redelivery. */
  commitTime: string;
  provenance: WriteProvenance | null;
}

/** Applies write provenance to an activity; provenance `actorId` overrides the row's writer column. */
function applyProvenance(activity: CdcActivity, { actorId, ...recorded }: WriteProvenance): void {
  Object.assign(activity, { ...recorded, actorId: actorId ?? activity.actorId } satisfies Partial<CdcActivity>);
}

/** Buffers changes per source transaction, suppresses cascaded channel deletes, and emits whole transactions at COMMIT. */
export class TransactionBuffer {
  private transaction: OpenTransaction | null = null;
  /** Kept changes awaiting `commitEndLsn` on COMMIT. */
  private keptChanges: Omit<PendingChange, 'commitEndLsn'>[] = [];

  private readonly deletedChannelIds = new Set<string>();

  private suppressedCount = 0;

  /** Total captured changes per table in the current transaction (kept and suppressed). */
  private readonly tableCounts = new Map<string, number>();

  /** Entity count deltas for suppressed cascaded deletes, per channel key. */
  private cascadeCounts: CounterDeltas = new Map();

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

  /** Opens a transaction buffer entry and returns commit time in Unix ms. */
  onBegin(msg: Pgoutput.MessageBegin): number {
    // Replication client reports LSN 0/0 as null, which is invalid for a commit.
    if (msg.commitLsn === null) throw new Error(`BEGIN of transaction ${msg.xid} carries no commit position`);
    const committedAt = commitTimeMs(msg);
    this.transaction = { xid: msg.xid, commitLsn: msg.commitLsn, commitTime: new Date(committedAt).toISOString(), provenance: null };
    return committedAt;
  }

  /** Buffers a change, suppressing child deletes cascaded from an already-seen channel delete. */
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

    // Cap per-transaction memory; oversized transactions discard and trigger a counter rebuild at COMMIT.
    if (this.keptChanges.length > this.maxChanges) {
      log.error('Transaction holds more changes than CDC buffers: it is discarded and the sync counters rebuilt at its commit', {
        xid: transaction.xid,
        maxChanges: this.maxChanges,
      });
      this.discard('oversized');
    }
  }

  /** Discards buffered changes for the open transaction; subsequent changes are counted only. */
  discard(label: string): void {
    const { transaction } = this;
    if (!transaction) throw new Error(`The bulk write ${label} was declared outside a transaction`);
    if (this.discarded) return;
    this.discarded = { label, xid: transaction.xid, changes: Object.fromEntries(this.tableCounts), committedAt: transaction.commitTime };
    this.keptChanges = [];
    this.deletedChannelIds.clear();
    this.cascadeCounts = new Map();
  }

  /** Records transaction provenance; the latest message wins for nested writes. */
  setProvenance(provenance: WriteProvenance): void {
    if (!this.transaction) throw new Error('A provenance message arrived outside a transaction');
    this.transaction.provenance = provenance;
  }

  /** True while the open transaction is discarded (changes are counted, not parsed). */
  get isDiscarding(): boolean {
    return this.discarded !== null;
  }

  onDiscardedChange(table: string): void {
    if (!this.discarded) throw new Error('No transaction is being discarded');
    this.discarded.changes[table] = (this.discarded.changes[table] ?? 0) + 1;
  }

  /**
   * Flushes kept changes on COMMIT after a second pass for child deletes preceding their parent.
   * @param commitEndLsn - Commit end LSN acknowledged once flushed.
   * @returns Discarded transaction summary for counter rebuild, or null if handed off normally.
   */
  async onCommit(commitEndLsn: string | null): Promise<DiscardedTransaction | null> {
    if (commitEndLsn === null) throw new Error('COMMIT carries no end position');
    const { discarded } = this;
    if (discarded) {
      this.reset();
      return discarded;
    }
    // Suppress child deletes that appeared before their parent channel delete in WAL order.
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

  /** Clears buffered transaction state for replay on the next subscription. */
  reset(): void {
    this.transaction = null;
    this.keptChanges = [];
    this.deletedChannelIds.clear();
    this.suppressedCount = 0;
    this.tableCounts.clear();
    this.cascadeCounts = new Map();
    this.discarded = null;
  }

  /** Accumulates entity count deltas for a suppressed cascaded delete. */
  private countCascadedDelete({ tableMeta, activity, rowData, oldRowData }: ParseMessageResult): void {
    for (const { channelKey, deltas } of getCountDeltas(tableMeta, activity, rowData, oldRowData ?? null)) {
      const counts = Object.fromEntries(Object.entries(deltas).filter(([key]) => key.startsWith(entityCountPrefix)));
      if (Object.keys(counts).length > 0) mergeDelta(this.cascadeCounts, channelKey, counts);
    }
  }

  /** Attaches cascade count deltas to the first kept channel delete, excluding deleted channels. */
  private attachCascadeCounts(kept: PendingChange[]): void {
    for (const channelId of this.deletedChannelIds) this.cascadeCounts.delete(channelId);
    if (this.cascadeCounts.size === 0) return;
    const carrier = kept.find(({ result: { activity } }) => activity.action === 'delete' && activity.entityType && isChannel(activity.entityType));
    if (carrier) carrier.cascadeCounts = this.cascadeCounts;
  }

  /** True when a delete targets a non-channel row under a channel deleted in this transaction. */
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

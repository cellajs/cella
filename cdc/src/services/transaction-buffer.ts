import { getTableName } from 'drizzle-orm';
import type { Pgoutput } from 'pg-logical-replication';
import { isChannel } from 'shared';
import type { WriteContext } from '#/modules/activities/activity-messages';
import { entityCountPrefix } from '#/modules/entities/counter-keys';
import { resourceLimits } from '../constants';
import { log } from '../lib/pino';
import type { CdcActivity, ParseMessageResult } from '../pipeline/parse-message';
import type { CounterDeltas, PendingEvent } from '../types';
import { channelIdColumnKeys } from '../utils/channel-columns';
import { commitTimeMs } from '../utils/commit-time';
import { mergeDelta } from '../utils/compute-unified-deltas';
import { getCountDeltas } from '../utils/count-deltas';

/** What the COMMIT of a discarded transaction reports: why it was discarded, which it was and the tracked changes it had. */
export interface DiscardedTransaction {
  /** The marker row's label, or `oversized` for a transaction past the limit. */
  label: string;
  xid: number;
  /** Its tracked changes per table, those before the discard included. */
  changes: Record<string, number>;
  /** When it committed: its changes got no activity. */
  committedAt: string;
}

/** What a BEGIN tells of its source transaction, and so of each of its changes. */
interface OpenTransaction {
  xid: number;
  /** Commit position: with a change's index it is the change's identity. */
  commitLsn: string;
  /**
   * When it committed. Its activities take this as `createdAt`: the activities key is (id, createdAt), so a change
   * delivered twice has to carry the same time both times to be recorded once.
   */
  commitTime: string;
  /** From its context message: who wrote, with what proof, in which request. */
  context: WriteContext | null;
}

/** Records the context of a write on one of its changes: its actor stands ahead of the row's writer column. */
function applyContext(activity: CdcActivity, { actorId, ...recorded }: WriteContext): void {
  Object.assign(activity, { ...recorded, actorId: actorId ?? activity.actorId } satisfies Partial<CdcActivity>);
}

/**
 * Buffers the changes of one source transaction and suppresses cascaded deletes as they arrive. Tracking
 * deleted channel ids bounds memory to surviving changes regardless of cascade size. A transaction leaves the buffer
 * whole, at its COMMIT, however long it takes to arrive: a part of one is never emitted. A transaction declared bulk
 * by its marker row, or one past `maxTransactionEvents` kept changes, is discarded: what it held is dropped, the rest
 * only counted, and its COMMIT reports the counts for the rebuild that replaces its changes. A change outside a
 * transaction throws, which the stream never sends.
 *
 * A suppressed delete is no activity, and it still counted: its row leaves the counts of every channel above the one
 * that was deleted. Those counts are summed per channel as the deletes arrive and leave with the channel's own delete.
 * So do the users of the memberships a channel below the organization took along.
 */
export class TransactionBuffer {
  /** The source transaction being buffered; null between two. */
  private transaction: OpenTransaction | null = null;
  /** Its kept changes, which take the end of its commit record at the COMMIT. */
  private pendingEvents: Omit<PendingEvent, 'commitEndLsn'>[] = [];

  /** Channel entity IDs deleted in the current transaction (streaming suppression). */
  private deletedChannelIds = new Set<string>();

  /** Count of changes suppressed in the current transaction. */
  private suppressedCount = 0;

  /** Every change of the current transaction per table, kept or suppressed: what a discard reports. */
  private tableCounts = new Map<string, number>();

  /** What the suppressed deletes of the current transaction take off the row counts, per channel key. */
  private cascadeCounts: CounterDeltas = new Map();

  /** Per channel below the organization: its organization and the users of its suppressed membership deletes. */
  private formerMembers = new Map<string, { organizationId: string; userIds: Set<string> }>();

  /** Set while the current transaction is discarded: its label, and the tracked changes it had so far. */
  private discarded: DiscardedTransaction | null = null;

  private onSurvivingEvents: (events: PendingEvent[]) => Promise<void>;

  private maxEvents: number;

  constructor(
    onSurvivingEvents: (events: PendingEvent[]) => Promise<void>,
    { maxEvents = resourceLimits.buffers.maxTransactionEvents }: { maxEvents?: number } = {},
  ) {
    this.onSurvivingEvents = onSurvivingEvents;
    this.maxEvents = maxEvents;
  }

  /**
   * Opens a source transaction.
   * @returns When it committed, in Unix milliseconds.
   */
  onBegin(msg: Pgoutput.MessageBegin): number {
    // The replication client reads position 0/0 as null, and no commit lies there.
    if (msg.commitLsn === null) throw new Error(`BEGIN of transaction ${msg.xid} carries no commit position`);
    const committedAt = commitTimeMs(msg);
    this.transaction = { xid: msg.xid, commitLsn: msg.commitLsn, commitTime: new Date(committedAt).toISOString(), context: null };
    return committedAt;
  }

  /** Drops cascaded child deletes inline once the parent channel entity delete has been seen. */
  async onEvent(lsn: string, result: ParseMessageResult, index: number): Promise<void> {
    const { transaction } = this;
    if (!transaction) throw new Error(`The change at ${lsn} arrived outside a transaction`);
    const table = getTableName(result.tableMeta.table);
    if (this.discarded) return this.onDiscardedChange(table);
    this.tableCounts.set(table, (this.tableCounts.get(table) ?? 0) + 1);

    const { activity } = result;
    activity.createdAt = transaction.commitTime;

    if (activity.action === 'delete' && activity.entityType && isChannel(activity.entityType) && activity.subjectId) {
      this.deletedChannelIds.add(activity.subjectId);
    }

    if (this.isCascadedDelete(result)) {
      this.countCascadedDelete(result);
      this.recordFormerMember(result);
      this.suppressedCount++;
      return;
    }

    this.pendingEvents.push({ lsn, commitLsn: transaction.commitLsn, index, xid: transaction.xid, result });

    // The transaction is held whole until its commit: past the limit it would take the process's memory with it.
    if (this.pendingEvents.length > this.maxEvents) {
      log.error('Transaction holds more changes than the worker buffers: it is discarded and the books rebuilt at its commit', {
        xid: transaction.xid,
        maxEvents: this.maxEvents,
      });
      this.discard('oversized');
    }
  }

  /**
   * Discards the open transaction: what it held is dropped, and every change until its COMMIT is only counted. The
   * marker row of a bulk transaction calls it ahead of the changes, the limit from within them.
   */
  discard(label: string): void {
    const { transaction } = this;
    if (!transaction) throw new Error(`A ${label} marker arrived outside a transaction`);
    if (this.discarded) return;
    this.discarded = { label, xid: transaction.xid, changes: Object.fromEntries(this.tableCounts), committedAt: transaction.commitTime };
    this.pendingEvents = [];
    this.deletedChannelIds.clear();
    this.cascadeCounts = new Map();
    this.formerMembers.clear();
  }

  /**
   * Sets the context of the open transaction, which its commit records on each change it keeps. The last one wins: a
   * nested write sends the same body again.
   */
  setContext(context: WriteContext): void {
    if (!this.transaction) throw new Error('A write context arrived outside a transaction');
    this.transaction.context = context;
  }

  /** Whether the open transaction is discarded: its changes are counted, not parsed or kept. */
  get isDiscarding(): boolean {
    return this.discarded !== null;
  }

  /** Counts a tracked change of a discarded transaction under its table. */
  onDiscardedChange(table: string): void {
    if (!this.discarded) throw new Error('No transaction is being discarded');
    this.discarded.changes[table] = (this.discarded.changes[table] ?? 0) + 1;
  }

  /**
   * Emits the surviving buffered changes; a second pass catches child deletes that preceded their parent.
   * @param commitEndLsn - End of the commit record, from the COMMIT: the position a flush of these changes acknowledges.
   * @returns What a discarded transaction had, for the rebuild and the acknowledgement that replace its flush; null
   *   for a transaction that was emitted.
   */
  async onCommit(commitEndLsn: string | null): Promise<DiscardedTransaction | null> {
    if (commitEndLsn === null) throw new Error('COMMIT carries no end position');
    const { discarded } = this;
    if (discarded) {
      this.reset();
      return discarded;
    }
    // Children that preceded their parent delete in WAL order; the parent-first case is already gone.
    const kept: PendingEvent[] = [];
    for (const event of this.pendingEvents) {
      if (this.isCascadedDelete(event.result)) {
        this.countCascadedDelete(event.result);
        this.recordFormerMember(event.result);
      } else kept.push({ ...event, commitEndLsn });
    }
    const suppressedCount = this.suppressedCount + this.pendingEvents.length - kept.length;
    if (suppressedCount > 0) {
      log.info('Suppressed cascaded delete events', { suppressedCount, processedCount: kept.length, deletedChannelIds: [...this.deletedChannelIds] });
    }
    this.attachCascadeCounts(kept);
    this.attachFormerMembers(kept);
    const context = this.transaction?.context;
    if (context) for (const { result } of kept) applyContext(result.activity, context);
    this.reset();

    if (kept.length > 0) await this.onSurvivingEvents(kept);
    return null;
  }

  /** Whether a transaction is currently being buffered. */
  get isBuffering(): boolean {
    return this.transaction !== null;
  }

  /** Forgets the transaction being buffered: the replication stream starts over and delivers it again. */
  reset(): void {
    this.transaction = null;
    this.pendingEvents = [];
    this.deletedChannelIds.clear();
    this.suppressedCount = 0;
    this.tableCounts.clear();
    this.cascadeCounts = new Map();
    this.formerMembers.clear();
    this.discarded = null;
  }

  /** Sums what a suppressed delete takes off the row counts. The row is dropped; only numbers per channel are kept. */
  private countCascadedDelete({ tableMeta, activity, rowData, oldRowData }: ParseMessageResult): void {
    for (const { channelKey, deltas } of getCountDeltas(tableMeta, activity, rowData, oldRowData ?? null)) {
      const counts = Object.fromEntries(Object.entries(deltas).filter(([key]) => key.startsWith(entityCountPrefix)));
      if (Object.keys(counts).length > 0) mergeDelta(this.cascadeCounts, channelKey, counts);
    }
  }

  /**
   * Hands the summed counts to the first channel delete that survives: recorded with it, once. Counts on a channel
   * this transaction deleted are left out: its counter row is nobody's book any more.
   */
  private attachCascadeCounts(kept: PendingEvent[]): void {
    for (const channelId of this.deletedChannelIds) this.cascadeCounts.delete(channelId);
    if (this.cascadeCounts.size === 0) return;
    const carrier = kept.find(({ result: { activity } }) => activity.action === 'delete' && activity.entityType && isChannel(activity.entityType));
    if (carrier) carrier.cascadeCounts = this.cascadeCounts;
  }

  /** Notes the user of a suppressed membership delete in a channel below the organization. */
  private recordFormerMember({ tableMeta, rowData }: ParseMessageResult): void {
    if (tableMeta.kind !== 'resource' || tableMeta.type !== 'membership') return;
    const { channelType, channelId, organizationId, userId } = rowData;
    if (channelType === 'organization' || typeof channelId !== 'string' || typeof organizationId !== 'string' || typeof userId !== 'string') return;
    const former = this.formerMembers.get(channelId) ?? { organizationId, userIds: new Set<string>() };
    former.userIds.add(userId);
    this.formerMembers.set(channelId, former);
  }

  /** Hands each kept channel delete the users of its memberships, unless its organization went too and took their rows along. */
  private attachFormerMembers(kept: PendingEvent[]): void {
    if (this.formerMembers.size === 0) return;
    for (const event of kept) {
      const { action, subjectId } = event.result.activity;
      const former = action === 'delete' && subjectId ? this.formerMembers.get(subjectId) : undefined;
      if (former && !this.deletedChannelIds.has(former.organizationId)) event.formerMemberIds = [...former.userIds];
    }
  }

  /** Whether a change is the delete of a row under a channel this transaction deleted, by the activity's channel id columns. */
  private isCascadedDelete({ activity }: ParseMessageResult): boolean {
    if (this.deletedChannelIds.size === 0 || activity.action !== 'delete') return false;

    // Never suppress the channel entity delete itself.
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

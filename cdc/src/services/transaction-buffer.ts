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

/** What the COMMIT of a discarded transaction reports. */
export interface DiscardedTransaction {
  /** The marker row's label, or `oversized` for a transaction past the limit. */
  label: string;
  xid: number;
  /** Its tracked changes per table, those before the discard included. */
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
  /** From the transaction's context message. */
  context: WriteContext | null;
}

/** A context's actor, when set, wins over the row's writer column. */
function applyContext(activity: CdcActivity, { actorId, ...recorded }: WriteContext): void {
  Object.assign(activity, { ...recorded, actorId: actorId ?? activity.actorId } satisfies Partial<CdcActivity>);
}

/**
 * Buffers the changes of one source transaction and suppresses deletes cascaded from a deleted channel.
 * A transaction leaves the buffer whole at its COMMIT: a part of one is never emitted.
 */
export class TransactionBuffer {
  /** The source transaction being buffered; null between two. */
  private transaction: OpenTransaction | null = null;
  /** Kept changes; each takes `commitEndLsn` at the COMMIT. */
  private pendingEvents: Omit<PendingEvent, 'commitEndLsn'>[] = [];

  private deletedChannelIds = new Set<string>();

  private suppressedCount = 0;

  /** Changes of the current transaction per table, kept or suppressed. */
  private tableCounts = new Map<string, number>();

  /** What the suppressed deletes take off the row counts, per channel key. */
  private cascadeCounts: CounterDeltas = new Map();

  /** Per channel below the organization: its organization and the users of its suppressed membership deletes. */
  private formerMembers = new Map<string, { organizationId: string; userIds: Set<string> }>();

  /** Set while the current transaction is discarded. */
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

    // The transaction is held whole until its commit: past the limit it would exhaust the process's memory.
    if (this.pendingEvents.length > this.maxEvents) {
      log.error('Transaction holds more changes than the worker buffers: it is discarded and the books rebuilt at its commit', {
        xid: transaction.xid,
        maxEvents: this.maxEvents,
      });
      this.discard('oversized');
    }
  }

  /** Drops what the open transaction held; every change until its COMMIT is only counted. */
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

  /** The last context wins: a nested write sends the same body again. */
  setContext(context: WriteContext): void {
    if (!this.transaction) throw new Error('A write context arrived outside a transaction');
    this.transaction.context = context;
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
   * Emits the surviving buffered changes; a second pass catches child deletes that preceded their parent.
   * @param commitEndLsn - The commit record's end, from the COMMIT: the position a flush of these changes acknowledges.
   * @returns What a discarded transaction had, for the rebuild that replaces its flush; null when it was emitted.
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

  /** Sums what a suppressed delete takes off the row counts; only numbers per channel are kept, never the row. */
  private countCascadedDelete({ tableMeta, activity, rowData, oldRowData }: ParseMessageResult): void {
    for (const { channelKey, deltas } of getCountDeltas(tableMeta, activity, rowData, oldRowData ?? null)) {
      const counts = Object.fromEntries(Object.entries(deltas).filter(([key]) => key.startsWith(entityCountPrefix)));
      if (Object.keys(counts).length > 0) mergeDelta(this.cascadeCounts, channelKey, counts);
    }
  }

  /** Hands the counts to the first kept channel delete, minus counts on channels this transaction deleted. */
  private attachCascadeCounts(kept: PendingEvent[]): void {
    for (const channelId of this.deletedChannelIds) this.cascadeCounts.delete(channelId);
    if (this.cascadeCounts.size === 0) return;
    const carrier = kept.find(({ result: { activity } }) => activity.action === 'delete' && activity.entityType && isChannel(activity.entityType));
    if (carrier) carrier.cascadeCounts = this.cascadeCounts;
  }

  private recordFormerMember({ tableMeta, rowData }: ParseMessageResult): void {
    if (tableMeta.kind !== 'resource' || tableMeta.type !== 'membership') return;
    const { channelType, channelId, organizationId, userId } = rowData;
    if (channelType === 'organization' || typeof channelId !== 'string' || typeof organizationId !== 'string' || typeof userId !== 'string') return;
    const former = this.formerMembers.get(channelId) ?? { organizationId, userIds: new Set<string>() };
    former.userIds.add(userId);
    this.formerMembers.set(channelId, former);
  }

  /** Hands each kept channel delete its former members, unless its organization was deleted too. */
  private attachFormerMembers(kept: PendingEvent[]): void {
    if (this.formerMembers.size === 0) return;
    for (const event of kept) {
      const { action, subjectId } = event.result.activity;
      const former = action === 'delete' && subjectId ? this.formerMembers.get(subjectId) : undefined;
      if (former && !this.deletedChannelIds.has(former.organizationId)) event.formerMemberIds = [...former.userIds];
    }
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

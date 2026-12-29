// review:unreviewed

import { getTableName } from 'drizzle-orm';
import type { Pgoutput } from 'pg-logical-replication';
import { actPrefix, provenancePrefix } from 'shared/sync/replication-constants';
import { syncBulkWritesTable } from '#/modules/entities/sync-state-db';
import { resourceLimits } from '../constants';
import { fence, fenceMessagePrefix } from '../lib/fence';
import { FlushBuffer } from '../lib/flush-buffer';
import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { type DiscardedTransaction, TransactionBuffer } from '../lib/transaction-buffer';
import { dropMessage, parseAct, parseWriteProvenance } from './parse-activity-message';
import { type DmlMessage, organizationIdOf, parseMessage } from './parse-message';
import { recordFlush } from './record-flush';
import { rebuildSyncCounters } from './sync-counters';

function isDmlMessage(msg: Pgoutput.Message): msg is DmlMessage {
  return msg.tag === 'insert' || msg.tag === 'update' || msg.tag === 'delete';
}

/** Published alongside captured tables; only `admin_role` can write it to declare a bulk transaction. */
const syncBulkWritesTableName = getTableName(syncBulkWritesTable);

/** Acknowledges `lsn` to the replication slot and saves it for the status timer; returns whether sent. */
async function acknowledgePosition(lsn: string): Promise<boolean> {
  // Stop acknowledging after a failure to avoid advancing past the failed change.
  if (flushBuffer.failed) return false;
  if (!(await replicationState.client?.acknowledge(lsn))) return false;
  replicationState.lastAckedLsn = lsn;
  return true;
}

const flushBuffer = new FlushBuffer(
  recordFlush,
  async (position) => {
    // Acknowledging a flush clears any prior failure.
    if (await acknowledgePosition(position)) replicationState.clearFailure();
  },
  resourceLimits.buffers.flushWindowMs,
);

// Failed flushes stop the subscription unacknowledged for replay on the next subscription.
flushBuffer.onFailed = (error, position) => {
  replicationState.recordFailure(position, error);
  void replicationState.client?.stop();
};

const txBuffer = new TransactionBuffer((changes) => flushBuffer.enqueue(changes));

/**
 * Replaces a discarded transaction's flush: flushes prior changes, rebuilds the sync counters of the organizations whose rows changed, then acknowledges COMMIT.
 * A backfill batch that kept every row's content rebuilds nothing, nor does a transaction outside every organization.
 */
async function replaceDiscardedTransaction(discarded: DiscardedTransaction, commitEndLsn: string): Promise<void> {
  const { label, contentKept, organizationIds, xid, changes, committedAt } = discarded;
  await flushBuffer.flush();
  if (flushBuffer.failed) return;
  const changeCount = Object.values(changes).reduce((sum, count) => sum + count, 0);
  if (changeCount > 0 && !contentKept) {
    const error = label === 'oversized' ? `oversized:${changeCount}` : label;
    const details = { error, xid, discardedChanges: changes, unrecordedFrom: committedAt, unrecordedUntil: committedAt };
    if (organizationIds.length > 0) await rebuildSyncCounters('bulk_write', organizationIds, details);
    else log.warn('A discarded transaction changed rows of no organization: they move no counter, and nothing is rebuilt', details);
  }
  if (await acknowledgePosition(commitEndLsn)) replicationState.clearFailure();
}

/** Count of in-flight data message handlers. */
let inFlightMessages = 0;

/** Per-transaction change counter (kept and suppressed) used as deterministic change index. */
let changesInTransaction = 0;

/** Monotonic subscription counter to detect stale handlers after reconnect. */
let subscriptionCount = 0;

/** Parses a Postgres LSN (e.g. `16/B374D848`) into a 64-bit byte offset. */
const lsnToBigInt = (lsn: string): bigint => {
  const [high = '0', low = '0'] = lsn.split('/');
  return (BigInt(`0x${high}`) << 32n) | BigInt(`0x${low}`);
};

/**
 * Acknowledges the latest keepalive LSN when idle and ahead, otherwise repeats the last acknowledged one (0/0 before the first).
 * Call from a timer: queued messages reach their handlers in microtasks, so none waits unseen while CDC looks idle.
 */
export async function acknowledgeStatus(): Promise<void> {
  const { lastKeepaliveLsn } = replicationState;
  const lastAckedLsn = replicationState.lastAckedLsn ?? '0/00000000';
  const idle = inFlightMessages === 0 && !txBuffer.isBuffering && flushBuffer.isIdle;

  // Keepalive LSN marks the end of streamed WAL, never inside an unstreamed commit.
  if (idle && lastKeepaliveLsn && lsnToBigInt(lastKeepaliveLsn) > lsnToBigInt(lastAckedLsn)) {
    if (await acknowledgePosition(lastKeepaliveLsn)) replicationState.clearFailure();
    return;
  }
  await replicationState.client?.acknowledge(lastAckedLsn);
}

/** Returns true if the current subscription ended due to a flush or handler failure. */
export function flushHasFailed(): boolean {
  return flushBuffer.failed;
}

/** Collects pgoutput messages for the active subscription and hands committed transactions to the flush buffer. */
export async function collectMessage(lsn: string, msg: Pgoutput.Message): Promise<void> {
  // Ignore remaining queued messages after failure; the next subscription replays them.
  if (flushBuffer.failed) return;
  inFlightMessages += 1;
  try {
    await bufferMessage(lsn, msg);
  } catch (error) {
    // Any unhandled message error fails the subscription without acknowledging past it.
    flushBuffer.fail(error, lsn);
  } finally {
    inFlightMessages -= 1;
  }
}

async function bufferMessage(lsn: string, msg: Pgoutput.Message): Promise<void> {
  switch (msg.tag) {
    case 'begin': {
      changesInTransaction = 0;
      const committedAt = txBuffer.onBegin(msg);
      replicationState.lagMs = Date.now() - committedAt;
      return;
    }
    case 'commit': {
      const { commitEndLsn } = msg;
      const discarded = await txBuffer.onCommit(commitEndLsn);
      if (discarded && commitEndLsn) await replaceDiscardedTransaction(discarded, commitEndLsn);
      return;
    }
    case 'message': {
      // Never throw on forged or invalid logical messages; drop and log them.
      if (msg.prefix === provenancePrefix) {
        if (!msg.transactional || !txBuffer.isBuffering) return dropMessage(msg.prefix, 'outside a transaction');
        const provenance = parseWriteProvenance(msg.content);
        if (provenance) txBuffer.setProvenance(provenance);
        return;
      }
      if (msg.prefix === actPrefix) {
        // Acts are emitted outside transactions after their outcome.
        if (msg.transactional || !msg.messageLsn) return dropMessage(msg.prefix, msg.transactional ? 'inside a transaction' : 'no position');
        const activity = parseAct(msg.content);
        if (activity) await flushBuffer.enqueue([{ lsn: msg.messageLsn, commitEndLsn: msg.messageLsn, activity }]);
        return;
      }
      if (msg.prefix !== fenceMessagePrefix) return;
      // Flush prior changes before signaling fence arrival; skip if the subscription ended mid-flush.
      const subscription = subscriptionCount;
      await flushBuffer.flush();
      if (!flushBuffer.failed && subscription === subscriptionCount) fence.messageArrived(new TextDecoder().decode(msg.content));
      return;
    }
  }

  if (!isDmlMessage(msg)) return;

  // Increment for every DML change to keep indices stable across replays.
  const index = changesInTransaction;
  changesInTransaction += 1;

  // Only an insert as the first change marks a bulk transaction; ignore other writes to this table.
  if (msg.relation.name === syncBulkWritesTableName) {
    if (index > 0 || msg.tag !== 'insert') return;
    const label = String(msg.new.label);
    const backfill = typeof msg.new.last_id === 'string';
    if (backfill) log.debug('A backfill batch is declared: its changes are discarded', { label });
    else log.info('A bulk transaction is declared: its changes are discarded and the sync counters rebuilt at its commit', { label });
    return txBuffer.discard(label, backfill);
  }

  // Count remaining changes in a discarded transaction without parsing.
  if (txBuffer.isDiscarding) return txBuffer.onDiscardedChange(msg.relation.name, msg.tag, organizationIdOf(msg));

  log.trace('CDC message received', { lsn, tag: msg.tag, table: msg.relation.name });

  // The status timer acknowledges past dropped changes.
  const parseResult = parseMessage(msg);
  if (!parseResult) return;

  await txBuffer.onChange(lsn, parseResult, index);
}

/** Runs `fn` exclusively between flushes. */
export function runBetweenFlushes<T>(fn: () => Promise<T>): Promise<T> {
  return flushBuffer.exclusive(fn);
}

/** Flushes pending changes at shutdown while the subscription can still acknowledge them. */
export async function drainBuffers(): Promise<void> {
  await flushBuffer.flush();
}

/** Clears buffered changes, awaits in-flight flushes, and resets keepalive state before a new subscription. */
export async function resetBuffers(): Promise<void> {
  subscriptionCount += 1;
  txBuffer.reset();
  await flushBuffer.reset();
  replicationState.lastKeepaliveLsn = null;
  changesInTransaction = 0;
}

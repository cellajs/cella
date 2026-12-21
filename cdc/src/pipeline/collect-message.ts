// review:unreviewed

import { getTableName } from 'drizzle-orm';
import type { Pgoutput } from 'pg-logical-replication';
import { provenancePrefix, securityEventPrefix } from 'shared/sync/replication';
import { syncBulkWritesTable } from '#/modules/entities/sync-state-db';
import { resourceLimits } from '../constants';
import { fence, fenceMessagePrefix } from '../lib/fence';
import { FlushBuffer } from '../lib/flush-buffer';
import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { type DiscardedTransaction, TransactionBuffer } from '../lib/transaction-buffer';
import { dropMessage, parseSecurityEvent, parseWriteProvenance } from './parse-activity-message';
import { type DmlMessage, parseMessage } from './parse-message';
import { recordAndHandOver } from './record-flush';
import { rebuildSyncCounters } from './verify';

function isDmlMessage(msg: Pgoutput.Message): msg is DmlMessage {
  return msg.tag === 'insert' || msg.tag === 'update' || msg.tag === 'delete';
}

/** Published beside the captured tables. Only `admin_role` writes it: no other login can declare a transaction bulk. */
const syncBulkWritesTableName = getTableName(syncBulkWritesTable);

/**
 * Acknowledges a position to the slot and keeps it for the status timer to repeat.
 * @returns Whether the position was sent.
 */
async function acknowledgePosition(lsn: string): Promise<boolean> {
  // Nothing more is acknowledged on this subscription after a failure: a later position would pass the failed change.
  if (flushBuffer.failed) return false;
  if (!(await replicationState.client?.acknowledge(lsn))) return false;
  replicationState.lastAckedLsn = lsn;
  return true;
}

const flushBuffer = new FlushBuffer(
  recordAndHandOver,
  async (position) => {
    // Once the flush's position is acknowledged, a failure recorded before the flush is behind CDC.
    if (await acknowledgePosition(position)) replicationState.clearFailure();
  },
  resourceLimits.buffers.flushWindowMs,
);

/** Every failure ends the subscription unacknowledged: the next subscription reads the same changes again. */
flushBuffer.onFailed = (error, position) => {
  replicationState.recordFailure(position, error);
  void replicationState.client?.stop();
};

const txBuffer = new TransactionBuffer((changes) => flushBuffer.enqueue(changes));

/**
 * Stands in for a discarded transaction's flush: records what came before, rebuilds the books when it changed captured
 * rows, and only then acknowledges its commit. A failed rebuild fails the subscription and runs again when the stream is read again.
 */
async function replaceDiscardedTransaction({ label, xid, changes, committedAt }: DiscardedTransaction, commitEndLsn: string): Promise<void> {
  await flushBuffer.flush();
  if (flushBuffer.failed) return;
  const changeCount = Object.values(changes).reduce((sum, count) => sum + count, 0);
  if (changeCount > 0) {
    const error = label === 'oversized' ? `oversized:${changeCount}` : label;
    await rebuildSyncCounters('bulk_write', { error, xid, discardedChanges: changes, unrecordedFrom: committedAt, unrecordedUntil: committedAt });
  }
  if (await acknowledgePosition(commitEndLsn)) replicationState.clearFailure();
}

/** Data messages whose handler has not returned yet. */
let inFlightMessages = 0;

/** How many changes of the open transaction were received, kept or not: a change's index in its transaction. */
let changesInTransaction = 0;

/** Counts subscriptions: a handler that outlives its subscription can tell. */
let subscriptionCount = 0;

/** Parses a pg_lsn such as '16/B374D848' into its byte position. */
const lsnToBigInt = (lsn: string): bigint => {
  const [high = '0', low = '0'] = lsn.split('/');
  return (BigInt(`0x${high}`) << 32n) | BigInt(`0x${low}`);
};

/**
 * Acknowledges the latest keepalive position while nothing is in flight: every earlier commit was streamed before it.
 * A stream's first keepalive precedes the changes it delivers again and clears a failure only if nothing was acknowledged yet.
 * @returns true when the keepalive position was acknowledged.
 */
async function acknowledgeIdlePosition(): Promise<boolean> {
  const { lastKeepaliveLsn, lastAckedLsn } = replicationState;
  const busy = inFlightMessages > 0 || txBuffer.isBuffering || !flushBuffer.isIdle;
  if (!lastKeepaliveLsn || busy) return false;

  // Acknowledged unchanged: the keepalive position is the end of what Postgres sent, never a byte of the next commit.
  if (lsnToBigInt(lastKeepaliveLsn) <= (lastAckedLsn ? lsnToBigInt(lastAckedLsn) : 0n)) return false;

  if (!(await acknowledgePosition(lastKeepaliveLsn))) return false;
  replicationState.clearFailure();
  return true;
}

/** Runs the idle check in the check phase, after every message queued from one socket read has reached its handler. */
export function scheduleIdleCheck(): void {
  setImmediate(() => void acknowledgeIdlePosition());
}

flushBuffer.onDrained = scheduleIdleCheck;

/** Whether the subscription ended on a failure. */
export function flushHasFailed(): boolean {
  return flushBuffer.failed;
}

/** Buffers the changes of a source transaction between its BEGIN and COMMIT, and hands the kept changes to a flush. */
export async function collectMessage(lsn: string, msg: Pgoutput.Message): Promise<void> {
  // After a failure this subscription is over: what the replication client still delivers is read again by the next one.
  if (flushBuffer.failed) return;
  inFlightMessages += 1;
  try {
    await bufferMessage(lsn, msg);
  } catch (error) {
    // A message that throws fails the subscription like a failed flush: nothing past it is acknowledged.
    flushBuffer.fail(error, lsn);
  } finally {
    inFlightMessages -= 1;
    if (inFlightMessages === 0) scheduleIdleCheck();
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
      // Neither message throws: a body anyone who runs SQL as the API's role can forge is dropped, counted and logged.
      if (msg.prefix === provenancePrefix) {
        if (!msg.transactional || !txBuffer.isBuffering) return dropMessage(msg.prefix, 'outside a transaction');
        const provenance = parseWriteProvenance(msg.content);
        if (provenance) txBuffer.setProvenance(provenance);
        return;
      }
      if (msg.prefix === securityEventPrefix) {
        // The API emits every event after its outcome, outside a transaction.
        if (msg.transactional || !msg.messageLsn) return dropMessage(msg.prefix, msg.transactional ? 'inside a transaction' : 'no position');
        const activity = await parseSecurityEvent(msg.content);
        if (activity) await flushBuffer.enqueue([{ lsn: msg.messageLsn, commitEndLsn: msg.messageLsn, activity }]);
        return;
      }
      if (msg.prefix !== fenceMessagePrefix) return;
      // The message follows a recount's snapshot: with all before it recorded, the stream is past the snapshot.
      // A subscription that ended during the flush dropped its pending changes: the message is read again.
      const subscription = subscriptionCount;
      await flushBuffer.flush();
      if (!flushBuffer.failed && subscription === subscriptionCount) fence.messageArrived(new TextDecoder().decode(msg.content));
      return;
    }
  }

  if (!isDmlMessage(msg)) return;

  // Counted for every change, kept or not: a change has the same index on every delivery.
  const index = changesInTransaction;
  changesInTransaction += 1;

  // An insert here declares its transaction a bulk write only as the first change; other changes of the table are dropped.
  if (msg.relation.name === syncBulkWritesTableName) {
    if (index > 0 || msg.tag !== 'insert') return;
    const label = String(msg.new.label);
    log.info('A bulk transaction is declared: its changes are discarded and the books rebuilt at its commit', { label });
    return txBuffer.discard(label);
  }

  // Every other change of a discarded transaction is of a captured table: it counts, unparsed.
  if (txBuffer.isDiscarding) return txBuffer.onDiscardedChange(msg.relation.name);

  log.trace('CDC message received', { lsn, tag: msg.tag, table: msg.relation.name });

  // The idle acknowledgement moves the slot past a change the parser drops.
  const parseResult = parseMessage(msg);
  if (!parseResult) return;

  replicationState.lastChangeAt = new Date();

  await txBuffer.onChange(lsn, parseResult, index);
}

/** Runs `fn` between two flushes: it sees every earlier flush, and the next flush waits until it resolves. */
export function runBetweenFlushes<T>(fn: () => Promise<T>): Promise<T> {
  return flushBuffer.exclusive(fn);
}

/** At shutdown: records what is pending while the subscription can still acknowledge it. */
export async function drainBuffers(): Promise<void> {
  await flushBuffer.flush();
}

/**
 * Before every subscription: drops buffered changes, which the slot delivers again, and waits for the flush in flight.
 * The keepalive position goes too: it can lie past changes the ended stream never recorded.
 */
export async function resetBuffers(): Promise<void> {
  subscriptionCount += 1;
  txBuffer.reset();
  await flushBuffer.reset();
  replicationState.lastKeepaliveLsn = null;
  changesInTransaction = 0;
}

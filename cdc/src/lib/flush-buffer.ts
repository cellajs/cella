// review:unreviewed

import { resourceLimits } from '../constants';
import type { PendingEntry } from '../types';
import { log } from './pino';

/**
 * Batches whole source transactions in commit order into flushes at least a window apart, or at once at the batch size.
 * A flush's position is acknowledged only after `recordAndHandOver` resolves.
 * A failed flush acknowledges nothing: CDC reads the stream again from the last acknowledged position.
 */
export class FlushBuffer {
  /** Source transactions in commit order, each with its kept changes, and security events, each alone. */
  private pending: PendingEntry[][] = [];
  private pendingCount = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** By `performance.now()`. */
  private lastFlushStart = Number.NEGATIVE_INFINITY;
  /** True while `recordAndHandOver` runs: its end schedules what arrived meanwhile. */
  private recording = false;
  /** Settles when the last flush or `exclusive` run asked for has ended; they run in the order they are asked for. */
  private turn: Promise<void> = Promise.resolve();
  /** Flushes and runs that are in progress or wait for their turn. */
  private turns = 0;
  private closedByFailure = false;

  private readonly recordAndHandOver: (transactions: PendingEntry[][]) => Promise<void>;
  private readonly acknowledge: (position: string) => Promise<void>;
  private readonly windowMs: number;
  private readonly batchSize: number;

  /** Called after a flush that left nothing pending. */
  onDrained: (() => void) | null = null;

  /** Called once on the first failure, with its position; the buffer stays closed until `reset`. */
  onFailed: ((error: unknown, position: string) => void) | null = null;

  /**
   * @param acknowledge - Called after each recorded flush, with the commit end position of its last source transaction.
   * @param batchSize - Pending changes from which a flush starts at once and the caller is held.
   */
  constructor(
    recordAndHandOver: (transactions: PendingEntry[][]) => Promise<void>,
    acknowledge: (position: string) => Promise<void>,
    windowMs: number,
    batchSize: number = resourceLimits.buffers.flushBatchSize,
  ) {
    this.recordAndHandOver = recordAndHandOver;
    this.acknowledge = acknowledge;
    this.windowMs = windowMs;
    this.batchSize = batchSize;
  }

  /** At the batch size, resolves only after the flush: the wait holds back the replication stream. */
  async enqueue(entries: PendingEntry[]): Promise<void> {
    if (entries.length === 0 || this.closedByFailure) return;

    this.pending.push(entries);
    this.pendingCount += entries.length;

    if (this.pendingCount >= this.batchSize) {
      await this.flush();
      return;
    }

    if (!this.recording) this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    const wait = this.lastFlushStart + this.windowMs - performance.now();
    if (wait <= 0 || this.pendingCount >= this.batchSize) {
      void this.flush();
      return;
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, wait);
  }

  /** Flushes now, ignoring the window: resolves once every change pending at the call is recorded. */
  async flush(): Promise<void> {
    this.clearTimer();
    await this.inTurn(() => this.flushPending());
  }

  private async flushPending(): Promise<void> {
    if (this.pendingCount === 0 || this.closedByFailure) return;

    const transactions = this.pending;
    const changeCount = this.pendingCount;
    this.pending = [];
    this.pendingCount = 0;
    this.lastFlushStart = performance.now();
    this.recording = true;

    try {
      await this.recordAndHandOver(transactions);
    } catch (error) {
      this.fail(error, transactions[0][0].lsn, changeCount);
      return;
    } finally {
      this.recording = false;
    }

    // A change's own position lies before its commit: acknowledging it would deliver the transaction again.
    const lastTransaction = transactions[transactions.length - 1];
    await this.acknowledge(lastTransaction[lastTransaction.length - 1].commitEndLsn);

    if (this.pendingCount > 0) this.scheduleFlush();
    else this.onDrained?.();
  }

  /** Runs `fn` while no flush is in progress and holds the next flush until `fn` resolves. */
  async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await this.inTurn(fn);
    } finally {
      if (this.pendingCount > 0) void this.flush();
    }
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    this.turns += 1;
    const run = this.turn.then(task);
    const ended = () => {
      this.turns -= 1;
    };
    this.turn = run.then(ended, ended);
    return run;
  }

  /**
   * Closes the buffer and drops what is pending: the stream is read again from the last acknowledged position.
   * @param position - The position of the failed message, or of a failed flush's first change.
   * @param changeCount - How many changes the failed flush held.
   */
  fail(error: unknown, position: string, changeCount = 0): void {
    if (this.closedByFailure) return;
    this.closedByFailure = true;
    this.dropPending();
    log.error('Flush failed: position not acknowledged, reading again from the last acknowledged one', { err: error, changeCount, position });
    this.onFailed?.(error, position);
  }

  /** Drops what is pending and reopens the buffer once no flush of the ended subscription is still being recorded. */
  async reset(): Promise<void> {
    this.dropPending();
    while (this.turns > 0) await this.turn;
    this.dropPending();
    this.closedByFailure = false;
    this.lastFlushStart = Number.NEGATIVE_INFINITY;
  }

  /** True from a failure until `reset`: nothing is taken, flushed or to be acknowledged meanwhile. */
  get failed(): boolean {
    return this.closedByFailure;
  }

  get isIdle(): boolean {
    return this.pendingCount === 0 && this.turns === 0;
  }

  private dropPending(): void {
    this.clearTimer();
    this.pending = [];
    this.pendingCount = 0;
  }

  private clearTimer(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }
}

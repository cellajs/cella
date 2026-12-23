// review:unreviewed

import { resourceLimits } from '../constants';
import type { PendingEntry } from '../types';
import { log } from './pino';
import { recordedOnSpan } from './tracing';

/**
 * Batches committed source transactions into flushes spaced by `windowMs` or triggered immediately at `batchSize`.
 * Acknowledges LSN only after `recordAndHandOver` succeeds; failures keep the LSN unacknowledged for replay.
 */
export class FlushBuffer {
  /** Committed transactions in order, plus standalone security events. */
  private pending: PendingEntry[][] = [];
  private pendingCount = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** `performance.now()` timestamp of last flush start. */
  private lastFlushStart = Number.NEGATIVE_INFINITY;
  /** True while `recordAndHandOver` runs; completion schedules any newly arrived entries. */
  private recording = false;
  /** Serialization chain for flushes and `exclusive` tasks. */
  private turn: Promise<void> = Promise.resolve();
  /** Count of in-progress and queued flush/exclusive turns. */
  private turns = 0;
  private closedByFailure = false;

  private readonly recordAndHandOver: (transactions: PendingEntry[][]) => Promise<void>;
  private readonly acknowledge: (position: string) => Promise<void>;
  private readonly windowMs: number;
  private readonly batchSize: number;

  /** Invoked after a flush empties the buffer. */
  onDrained: (() => void) | null = null;

  /** Invoked once on first failure with its LSN; buffer remains closed until `reset`. */
  onFailed: ((error: unknown, position: string) => void) | null = null;

  /**
   * @param acknowledge - Invoked after each flush with the commit end LSN of its last transaction.
   * @param batchSize - Pending count that triggers an immediate flush with backpressure.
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

  /** Enqueues entries; awaits flush when `batchSize` is reached to apply stream backpressure. */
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

  /** Flushes immediately, bypassing `windowMs`, and resolves once all pending entries are recorded. */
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

    // Acknowledge commit end LSN; a change's own LSN precedes its commit and would replay the transaction.
    const lastTransaction = transactions[transactions.length - 1];
    await this.acknowledge(lastTransaction[lastTransaction.length - 1].commitEndLsn);

    if (this.pendingCount > 0) this.scheduleFlush();
    else this.onDrained?.();
  }

  /** Runs `fn` exclusively between flushes. */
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
   * Closes the buffer and drops pending entries for replay from the last acknowledged LSN.
   * @param position - LSN of the failed message or first change in the failed flush.
   * @param changeCount - Number of changes in the failed flush.
   */
  fail(error: unknown, position: string, changeCount = 0): void {
    if (this.closedByFailure) return;
    this.closedByFailure = true;
    this.dropPending();
    log.error('Flush failed: position not acknowledged, reading again from the last acknowledged one', {
      err: error,
      changeCount,
      position,
      ...(recordedOnSpan(error) && { spanHoldsException: true }),
    });
    this.onFailed?.(error, position);
  }

  /** Drops pending entries, awaits in-flight turns, and reopens the buffer. */
  async reset(): Promise<void> {
    this.dropPending();
    while (this.turns > 0) await this.turn;
    this.dropPending();
    this.closedByFailure = false;
    this.lastFlushStart = Number.NEGATIVE_INFINITY;
  }

  /** True from failure until `reset`; rejects new work and acknowledgements. */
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

// review:unreviewed

import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { TracerProvider } from '@opentelemetry/sdk-trace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FlushBuffer } from '../lib/flush-buffer';
import { log } from '../lib/pino';
import { withSpan } from '../lib/tracing';
import type { PendingEntry } from '../types';
import { mockPendingChange } from './factories';

const position = (offset: number) => `0/${offset.toString(16).toUpperCase()}`;

const transaction = (first: number, count = 1, commitEndLsn = position(first + count - 1)): PendingEntry[] =>
  Array.from({ length: count }, (_, i) => ({ ...mockPendingChange({ lsn: position(first + i) }), commitEndLsn }));

const lsnsOf = (transactions: PendingEntry[][]) => transactions.map((entries) => entries.map((entry) => entry.lsn));

/** A `recordAndHandOver` that holds every flush until the test releases it. */
const heldFlushes = (flushes: PendingEntry[][][]) => {
  const releases: (() => void)[] = [];
  const failures: ((error: Error) => void)[] = [];
  const recordAndHandOver = vi.fn(
    (transactions: PendingEntry[][]) =>
      new Promise<void>((resolve, reject) => {
        flushes.push(transactions);
        releases.push(resolve);
        failures.push(reject);
      }),
  );
  return { recordAndHandOver, releases, failures };
};

/** Flushes one change at `0/0`: a change enqueued next waits until that flush's window ends. */
const flushFirst = async (buffer: FlushBuffer) => {
  await buffer.enqueue(transaction(0));
  await vi.advanceTimersByTimeAsync(0);
};

describe('FlushBuffer', () => {
  let flushes: PendingEntry[][][];
  let acknowledged: string[];
  let recordAndHandOver: (transactions: PendingEntry[][]) => Promise<void>;
  let acknowledge: (position: string) => Promise<void>;

  beforeEach(() => {
    vi.useFakeTimers();
    flushes = [];
    acknowledged = [];
    recordAndHandOver = vi.fn(async (transactions: PendingEntry[][]) => {
      flushes.push(transactions);
    });
    acknowledge = vi.fn(async (position: string) => {
      acknowledged.push(position);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('at the batch size', () => {
    it('flushes each source transaction as it arrives when one change fills a batch', async () => {
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10, 1);

      await buffer.enqueue(transaction(1, 2));
      await buffer.enqueue(transaction(3));

      expect(lsnsOf(flushes[0])).toEqual([['0/1', '0/2']]);
      expect(lsnsOf(flushes[1])).toEqual([['0/3']]);
      expect(acknowledged).toEqual(['0/2', '0/3']);
    });

    it('ignores a source transaction without kept changes', async () => {
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10, 1);
      await buffer.enqueue([]);
      expect(recordAndHandOver).not.toHaveBeenCalled();
      expect(acknowledge).not.toHaveBeenCalled();
    });

    it('flushes a batch without waiting for the window, and holds the caller until it is flushed', async () => {
      const held = heldFlushes(flushes);
      const buffer = new FlushBuffer(held.recordAndHandOver, acknowledge, 10, 3);
      await buffer.enqueue(transaction(0));
      held.releases[0]();
      await vi.advanceTimersByTimeAsync(1);

      await buffer.enqueue(transaction(1, 2));
      let resolved = false;
      const caller = buffer.enqueue(transaction(3)).then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(0);

      // The window of the first flush runs until 10.
      expect(flushes).toHaveLength(2);
      expect(resolved).toBe(false);

      held.releases[1]();
      await caller;
      expect(resolved).toBe(true);
      expect(acknowledged).toEqual(['0/0', '0/3']);
    });
  });

  describe('the window', () => {
    it('flushes a change at once when the last flush started a window ago or more', async () => {
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10);

      await buffer.enqueue(transaction(1));
      await vi.advanceTimersByTimeAsync(0);
      expect(lsnsOf(flushes[0])).toEqual([['0/1']]);
      expect(acknowledged).toEqual(['0/1']);

      await vi.advanceTimersByTimeAsync(10);
      await buffer.enqueue(transaction(2));
      await vi.advanceTimersByTimeAsync(0);
      expect(lsnsOf(flushes[1])).toEqual([['0/2']]);
      expect(acknowledged).toEqual(['0/1', '0/2']);
    });

    it('flushes what arrives inside a window when it ends: flushes start a window apart, never back to back', async () => {
      const starts: number[] = [];
      const start = performance.now();
      recordAndHandOver = vi.fn(async (transactions: PendingEntry[][]) => {
        starts.push(performance.now() - start);
        flushes.push(transactions);
      });
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10);

      await buffer.enqueue(transaction(1));
      await vi.advanceTimersByTimeAsync(3);
      await buffer.enqueue(transaction(2));
      await vi.advanceTimersByTimeAsync(4);
      await buffer.enqueue(transaction(3));
      await vi.advanceTimersByTimeAsync(20);

      expect(starts).toEqual([0, 10]);
      expect(lsnsOf(flushes[1])).toEqual([['0/2'], ['0/3']]);
      expect(acknowledged).toEqual(['0/1', '0/3']);
    });

    it('flushes what arrived during a flush when its window ends, or as it ends once it outlasted the window', async () => {
      const held = heldFlushes(flushes);
      const buffer = new FlushBuffer(held.recordAndHandOver, acknowledge, 10);

      await buffer.enqueue(transaction(1));
      await vi.advanceTimersByTimeAsync(2);
      await buffer.enqueue(transaction(2));
      held.releases[0]();
      await vi.advanceTimersByTimeAsync(5);
      expect(flushes).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(3);
      expect(lsnsOf(flushes[1])).toEqual([['0/2']]);

      await buffer.enqueue(transaction(3));
      await vi.advanceTimersByTimeAsync(15);
      held.releases[1]();
      await vi.advanceTimersByTimeAsync(0);
      expect(lsnsOf(flushes[2])).toEqual([['0/3']]);
    });

    it('collects source transactions for the window and flushes them together, in commit order', async () => {
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10);
      await flushFirst(buffer);

      await buffer.enqueue(transaction(1));
      await buffer.enqueue(transaction(2, 2));
      expect(flushes).toHaveLength(1);
      expect(buffer.isIdle).toBe(false);

      await vi.advanceTimersByTimeAsync(10);

      expect(flushes).toHaveLength(2);
      expect(lsnsOf(flushes[1])).toEqual([['0/1'], ['0/2', '0/3']]);
      expect(acknowledged).toEqual(['0/0', '0/3']);
      expect(buffer.isIdle).toBe(true);
    });

    it('takes everything that is pending in one flush, whole source transactions only', async () => {
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10, 1000);
      await flushFirst(buffer);

      await buffer.enqueue(transaction(1, 2));
      await buffer.enqueue(transaction(3, 600));
      await buffer.enqueue(transaction(700, 1));
      await vi.advanceTimersByTimeAsync(10);

      expect(flushes.slice(1).map((transactions) => transactions.map((entries) => entries.length))).toEqual([[2, 600, 1]]);
    });

    it('acknowledges the end of the commit of its last source transaction, not the position of its last change', async () => {
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10);
      await flushFirst(buffer);

      // The commit record of each source transaction lies after its last change.
      await buffer.enqueue(transaction(1, 2, '0/50'));
      await buffer.enqueue(transaction(3, 2, '0/90'));
      await vi.advanceTimersByTimeAsync(10);

      // The commit at 0/90 lies after the last change, 0/4: acknowledging 0/4 would deliver the second transaction again.
      expect(acknowledged).toEqual(['0/0', '0/90']);
    });

    it('runs one flush at a time: what arrives meanwhile goes into the next, in order', async () => {
      const held = heldFlushes(flushes);
      const buffer = new FlushBuffer(held.recordAndHandOver, acknowledge, 10);

      await buffer.enqueue(transaction(1));
      await vi.advanceTimersByTimeAsync(10);
      await buffer.enqueue(transaction(2));
      await buffer.enqueue(transaction(3));
      await vi.advanceTimersByTimeAsync(10);
      expect(flushes).toHaveLength(1);

      held.releases[0]();
      await vi.advanceTimersByTimeAsync(0);
      expect(lsnsOf(flushes[1])).toEqual([['0/2'], ['0/3']]);
      expect(acknowledged).toEqual(['0/1']);

      held.releases[1]();
      await vi.advanceTimersByTimeAsync(0);
      expect(acknowledged).toEqual(['0/1', '0/3']);
    });

    it('reports when a flush left nothing pending', async () => {
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10);
      const onDrained = vi.fn();
      buffer.onDrained = onDrained;

      await buffer.enqueue(transaction(1));
      await buffer.flush();

      expect(onDrained).toHaveBeenCalledOnce();
    });
  });

  describe('a run between two flushes', () => {
    it('must not wait until no change is pending: it takes the gap after the flush in flight, and the next flush waits for it', async () => {
      const held = heldFlushes(flushes);
      const buffer = new FlushBuffer(held.recordAndHandOver, acknowledge, 10);

      await buffer.enqueue(transaction(1));
      await vi.advanceTimersByTimeAsync(10);
      // Changes keep arriving while the first flush records, before and after the run is asked for.
      await buffer.enqueue(transaction(2));
      let flushesBefore = -1;
      let release: () => void = () => {};
      const run = buffer.exclusive(
        () =>
          new Promise<void>((resolve) => {
            flushesBefore = flushes.length;
            release = resolve;
          }),
      );
      await buffer.enqueue(transaction(3));

      held.releases[0]();
      await vi.advanceTimersByTimeAsync(10);
      expect(flushesBefore).toBe(1);
      expect(flushes).toHaveLength(1);
      expect(buffer.isIdle).toBe(false);

      release();
      await run;
      await vi.advanceTimersByTimeAsync(0);
      expect(lsnsOf(flushes[1])).toEqual([['0/2'], ['0/3']]);
    });
  });

  describe('a flush that fails', () => {
    it('acknowledges nothing, drops what is pending and reports the failure once', async () => {
      const held = heldFlushes(flushes);
      const buffer = new FlushBuffer(held.recordAndHandOver, acknowledge, 10);
      const onFailed = vi.fn();
      buffer.onFailed = onFailed;

      await buffer.enqueue(transaction(1));
      await vi.advanceTimersByTimeAsync(10);
      // Arrives while the first flush runs, and waits for the next.
      await buffer.enqueue(transaction(2));
      const failure = new Error('constraint violated');
      held.failures[0](failure);
      await vi.advanceTimersByTimeAsync(10);

      expect(held.recordAndHandOver).toHaveBeenCalledOnce();
      expect(acknowledge).not.toHaveBeenCalled();
      expect(onFailed).toHaveBeenCalledExactlyOnceWith(failure, '0/1');
      expect(buffer.failed).toBe(true);
      expect(buffer.isIdle).toBe(true);
    });

    it('fails the same way for a message that never reached a flush, and once only', async () => {
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10);
      const onFailed = vi.fn();
      buffer.onFailed = onFailed;
      await flushFirst(buffer);
      await buffer.enqueue(transaction(1));

      const failure = new Error('unreadable message');
      buffer.fail(failure, '0/7');
      buffer.fail(new Error('a second one'), '0/8');
      await vi.advanceTimersByTimeAsync(10);

      expect(onFailed).toHaveBeenCalledExactlyOnceWith(failure, '0/7');
      expect(recordAndHandOver).toHaveBeenCalledOnce();
      expect(acknowledged).toEqual(['0/0']);
    });

    it('marks the line of a failure its span recorded, which a monitor counts from the span alone', async () => {
      // A sampled span, as the started SDK makes one
      trace.setGlobalTracerProvider(new TracerProvider());
      context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
      vi.mocked(log.error).mockClear();
      try {
        const failure = new Error('constraint violated');
        const buffer = new FlushBuffer(() => withSpan('flush', {}, () => Promise.reject(failure)), acknowledge, 10);
        await buffer.enqueue(transaction(1));
        await vi.advanceTimersByTimeAsync(10);
        const unread = new Error('unreadable message');
        new FlushBuffer(recordAndHandOver, acknowledge, 10).fail(unread, '0/7');

        expect(vi.mocked(log.error).mock.calls.map(([, meta]) => meta)).toEqual([
          { err: failure, changeCount: 1, position: '0/1', spanHoldsException: true },
          { err: unread, changeCount: 0, position: '0/7' },
        ]);
      } finally {
        trace.disable();
        context.disable();
      }
    });

    it('takes no changes until it is reset: they are read again from the acknowledged position', async () => {
      let fail = true;
      recordAndHandOver = vi.fn(async (transactions: PendingEntry[][]) => {
        if (fail) throw new Error('down');
        flushes.push(transactions);
      });
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10, 1);

      await buffer.enqueue(transaction(1));
      await buffer.enqueue(transaction(2));
      expect(recordAndHandOver).toHaveBeenCalledOnce();
      expect(acknowledge).not.toHaveBeenCalled();

      fail = false;
      await buffer.reset();
      expect(buffer.failed).toBe(false);
      expect(buffer.isIdle).toBe(true);
      await buffer.enqueue(transaction(1));

      expect(lsnsOf(flushes[0])).toEqual([['0/1']]);
      expect(acknowledged).toEqual(['0/1']);
    });
  });

  describe('a reset before a new subscription', () => {
    it('must not resolve while a flush is in flight, and must not flush what was pending behind it', async () => {
      const held = heldFlushes(flushes);
      const buffer = new FlushBuffer(held.recordAndHandOver, acknowledge, 10);

      await buffer.enqueue(transaction(1));
      await vi.advanceTimersByTimeAsync(10);
      // Pending behind the flush in flight: its window would flush it next.
      await buffer.enqueue(transaction(2));

      let reset = false;
      const resetting = buffer.reset().then(() => {
        reset = true;
      });
      await vi.advanceTimersByTimeAsync(50);
      // The flush of the subscription that ended is still recording: a rebuild must not start beside it.
      expect(reset).toBe(false);

      held.releases[0]();
      await resetting;
      await vi.advanceTimersByTimeAsync(50);

      expect(reset).toBe(true);
      expect(held.recordAndHandOver).toHaveBeenCalledOnce();
      expect(lsnsOf(flushes[0])).toEqual([['0/1']]);
      expect(buffer.isIdle).toBe(true);
    });

    it('waits for a flush in flight that fails, and opens the buffer after it', async () => {
      const held = heldFlushes(flushes);
      const buffer = new FlushBuffer(held.recordAndHandOver, acknowledge, 10);
      const onFailed = vi.fn();
      buffer.onFailed = onFailed;

      await buffer.enqueue(transaction(1));
      await vi.advanceTimersByTimeAsync(10);
      const resetting = buffer.reset();
      held.failures[0](new Error('connection lost'));
      await resetting;

      expect(onFailed).toHaveBeenCalledOnce();
      expect(buffer.failed).toBe(false);
      await buffer.enqueue(transaction(1));
      await vi.advanceTimersByTimeAsync(10);
      expect(flushes).toHaveLength(2);
    });

    it('waits for what runs between two flushes', async () => {
      const buffer = new FlushBuffer(recordAndHandOver, acknowledge, 10);
      let release: () => void = () => {};
      void buffer.exclusive(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );

      let reset = false;
      const resetting = buffer.reset().then(() => {
        reset = true;
      });
      await vi.advanceTimersByTimeAsync(10);
      expect(reset).toBe(false);

      release();
      await resetting;
      expect(reset).toBe(true);
    });
  });
});

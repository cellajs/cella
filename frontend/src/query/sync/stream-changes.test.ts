// review:unreviewed

import '~/query/tests/query-client-env';
import type { StreamChange } from 'sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RemovedRows } from '~/query/sync/sync-events';

// Mock the boundaries: the cache operations and the fetch queue.
const removeEntityDetailsBelow = vi.fn();
vi.mock('~/query/sync/sync-cache', () => ({
  removeEntityDetailsBelow: (...a: unknown[]) => removeEntityDetailsBelow(...a),
}));
const dropRows = vi.fn();
vi.mock('~/query/sync/sync-cursor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/query/sync/sync-cursor')>()),
  dropRows: (...a: unknown[]) => dropRows(...a),
}));
const enqueueRange = vi.fn();
const invalidateUndelivered = vi.fn();
vi.mock('~/query/sync/fetch-prioritizer', () => ({
  enqueueRange: (...a: unknown[]) => enqueueRange(...a),
  invalidateUndelivered: (...a: unknown[]) => invalidateUndelivered(...a),
}));
vi.mock('~/query/lists/entity-query-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/query/lists/entity-query-registry')>()),
  getEntityQueryKeys: () => ({ detail: { byId: (id: string) => ['attachment', 'detail', id] } }),
}));

const { handleStreamChange } = await import('~/query/sync/stream-changes');
const { onRowsRemoved } = await import('~/query/sync/sync-events');
const { queryClient } = await import('~/query/query-client');

const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
/** The ids whose cached detail was invalidated. */
const invalidatedDetailIds = () => invalidateQueries.mock.calls.map(([filters]) => filters?.queryKey?.[2]);

const change = (overrides: Partial<StreamChange> = {}): StreamChange => ({
  action: 'update',
  productType: 'attachment',
  organizationId: 'org-1',
  channelId: null,
  path: 'org-1',
  afterSeq: 6,
  untilSeq: 7,
  rows: [{ subjectId: 'att-7', seq: 7 }],
  jitterWindow: null,
  ...overrides,
});

const noRange = { afterSeq: null, untilSeq: null };
const gone = (...ids: string[]) => ids.map((subjectId) => ({ subjectId, seq: null }));

afterEach(() => vi.clearAllMocks());

describe('a frame whose handling fails', () => {
  it('has its lane read again: nothing tells which of its rows the caches took', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    enqueueRange.mockImplementationOnce(() => {
      throw new Error('handler failed');
    });

    handleStreamChange(change());

    expect(invalidateUndelivered).toHaveBeenCalledExactlyOnceWith('attachment', 'org-1', 'org-1', true);
  });
});

describe('a hard delete of several rows', () => {
  it('clears the detail, the stored file and the unseen count of every row, not the first alone', () => {
    const removed: RemovedRows[] = [];
    const stop = onRowsRemoved((event) => void removed.push(event));

    handleStreamChange(change({ action: 'delete', ...noRange, rows: gone('att-a', 'att-b') }));
    stop();

    expect(invalidatedDetailIds()).toEqual(['att-a', 'att-b']);
    // The download service purges the stored files and the seen module decrements the unseen counts on this event.
    expect(removed).toEqual([{ productType: 'attachment', organizationId: 'org-1', channelId: null, ids: ['att-a', 'att-b'], softDeleted: false }]);
  });
});

describe('a soft delete: a delete carrying its tombstone', () => {
  it('fetches the tombstone as an update is fetched, and announces the delete at once', () => {
    const removed: RemovedRows[] = [];
    const stop = onRowsRemoved((event) => void removed.push(event));

    handleStreamChange(change({ action: 'delete' }));
    stop();

    expect(enqueueRange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ afterSeq: 6, untilSeq: 7 }));
    expect(invalidateQueries).not.toHaveBeenCalled();
    // Whenever the range is fetched, the stored file goes now.
    expect(removed).toEqual([expect.objectContaining({ ids: ['att-7'], softDeleted: true })]);
  });

  it('removes a hard-deleted row of the same frame by id, and fetches only the tombstone', () => {
    handleStreamChange(change({ action: 'delete', rows: [{ subjectId: 'att-7', seq: 7 }, ...gone('att-gone')] }));

    expect(enqueueRange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ afterSeq: 6, untilSeq: 7 }));
    expect(invalidatedDetailIds()).toEqual(['att-gone']);
  });
});

describe('a move-out', () => {
  it('drops each listed row by id from the cache', () => {
    handleStreamChange(change({ action: 'moveOut', ...noRange, rows: gone('att-a', 'att-b') }));

    expect(dropRows).toHaveBeenCalledExactlyOnceWith({ productType: 'attachment', organizationId: 'org-1' }, ['att-a', 'att-b']);
    expect(invalidateUndelivered).not.toHaveBeenCalled();
    expect(enqueueRange).not.toHaveBeenCalled();
  });
});

describe('a frame past the row cap', () => {
  it('fetches its range, the tombstones of a soft delete included: the range counts each of them once', () => {
    const removed: RemovedRows[] = [];
    const stop = onRowsRemoved((event) => void removed.push(event));

    handleStreamChange(change({ action: 'delete', afterSeq: 40, untilSeq: 190, rows: null }));
    stop();

    expect(enqueueRange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ afterSeq: 40, untilSeq: 190 }));
    expect(removed).toEqual([]);
    expect(invalidateUndelivered).not.toHaveBeenCalled();
  });

  it('without a range reads the lane again, and drops the details below the channel the rows left', () => {
    handleStreamChange(change({ action: 'update', ...noRange, rows: null }));
    expect(invalidateUndelivered).toHaveBeenCalledExactlyOnceWith('attachment', 'org-1', 'org-1', true);
    expect(removeEntityDetailsBelow).not.toHaveBeenCalled();

    // The frame identifies no channel: the call falls back to the organization.
    handleStreamChange(change({ action: 'delete', ...noRange, rows: null }));
    expect(removeEntityDetailsBelow).toHaveBeenLastCalledWith('attachment', 'org-1');

    // The reader lost these rows: none of their details may stay on the device.
    handleStreamChange(change({ action: 'moveOut', channelId: 'old-home', ...noRange, rows: null }));
    expect(removeEntityDetailsBelow).toHaveBeenLastCalledWith('attachment', 'old-home');
    expect(invalidateUndelivered).toHaveBeenCalledTimes(3);
    expect(enqueueRange).not.toHaveBeenCalled();
  });
});

// review:unreviewed

import '~/query/tests/query-client-env';
import type { StreamChange } from 'sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RemovedRows } from '~/query/sync/sync-events';

// Mock the boundaries: the cache operations, the fetch queue, the browser tab's source id and the signed-in user.
const removeEntityDetailsBelow = vi.fn();
vi.mock('~/query/sync/cache-ops', () => ({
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
vi.mock('~/query/writes/stx', async (importOriginal) => ({ ...(await importOriginal<typeof import('~/query/writes/stx')>()), sourceId: 'tab-a' }));
const session = { user: { id: 'user-a' } };
vi.mock('~/modules/user/user-store', () => ({ userStore: { getState: () => session } }));

const { handleStreamChange } = await import('~/query/sync/stream-changes');
const { onRowsRemoved } = await import('~/query/sync/sync-events');
const { queryClient } = await import('~/query/query-client');

const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
/** The ids whose cached detail was invalidated. */
const invalidatedDetailIds = () => invalidateQueries.mock.calls.map(([filters]) => filters?.queryKey?.[2]);

type ChangeRow = StreamChange['rows'][number];

const stx = { mutationId: 'mut-1', sourceId: 'tab-a', fieldTimestamps: {} };

const row = (seq: number, overrides: Partial<ChangeRow> = {}): ChangeRow => ({ subjectId: `att-${seq}`, seq, stx, actorId: 'user-a', ...overrides });

const change = (overrides: Partial<StreamChange> = {}): StreamChange => ({
  action: 'update',
  productType: 'attachment',
  organizationId: 'org-1',
  tenantId: 'tenant-1',
  channelId: null,
  path: 'org-1',
  rows: [row(7)],
  overflow: null,
  jitterWindow: null,
  propagation: null,
  ...overrides,
});

afterEach(() => vi.clearAllMocks());

describe('the echo of a tab’s own write', () => {
  it('must not treat another user’s write with a copied sourceId as the tab’s own echo', () => {
    // User B read tab A's source id from a row A wrote and sent it on B's own write.
    handleStreamChange(change({ rows: [row(7, { actorId: 'user-b' })] }));
    expect(enqueueRange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ afterSeq: 6, untilSeq: 7 }));

    // A row that names no writer cannot be the tab's either.
    handleStreamChange(change({ rows: [row(7, { actorId: null })] }));
    expect(enqueueRange).toHaveBeenCalledTimes(2);

    // The tab's own write stays an echo: it fetches nothing.
    handleStreamChange(change());
    expect(enqueueRange).toHaveBeenCalledTimes(2);
  });

  it('fetches nothing for a frame of several rows the tab wrote, and only the others of a mixed one', () => {
    handleStreamChange(change({ rows: [row(7), row(9)] }));
    expect(enqueueRange).not.toHaveBeenCalled();

    // Another writer's rows 10 and 12 surround the tab's row 11: one range covers 10 to 12.
    handleStreamChange(change({ rows: [row(10, { actorId: 'user-b' }), row(11), row(12, { actorId: 'user-b' })] }));
    expect(enqueueRange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ afterSeq: 9, untilSeq: 12 }));
  });
});

describe('a frame whose handling fails', () => {
  it('has its lane read again: nothing tells which of its rows the caches took', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    enqueueRange.mockImplementationOnce(() => {
      throw new Error('handler failed');
    });

    handleStreamChange(change({ rows: [row(7, { actorId: 'user-b' })] }));

    expect(invalidateUndelivered).toHaveBeenCalledExactlyOnceWith('attachment', 'org-1', 'org-1', true);
  });
});

describe('a hard delete of several rows', () => {
  it('clears the detail, the stored file and the unseen count of every row, not the first alone', () => {
    const removed: RemovedRows[] = [];
    const stop = onRowsRemoved((event) => void removed.push(event));

    handleStreamChange(change({ action: 'delete', rows: [row(0, { subjectId: 'att-a', seq: null }), row(0, { subjectId: 'att-b', seq: null })] }));
    stop();

    expect(invalidatedDetailIds()).toEqual(['att-a', 'att-b']);
    // The download service purges the stored files and the seen module decrements the unseen counts on this event.
    expect(removed).toEqual([{ productType: 'attachment', organizationId: 'org-1', channelId: null, ids: ['att-a', 'att-b'], softDeleted: false }]);
  });
});

describe('a soft delete: a delete carrying its tombstone', () => {
  it('fetches the tombstone as an update is fetched, and the tab’s own soft delete is an echo that fetches nothing', () => {
    const removed: RemovedRows[] = [];
    const stop = onRowsRemoved((event) => void removed.push(event));

    handleStreamChange(change({ action: 'delete', rows: [row(8, { actorId: 'user-b' })] }));
    expect(enqueueRange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ afterSeq: 7, untilSeq: 8 }));
    expect(invalidateQueries).not.toHaveBeenCalled();

    handleStreamChange(change({ action: 'delete', rows: [row(9)] }));
    stop();
    expect(enqueueRange).toHaveBeenCalledTimes(1);
    // Another member's delete is announced at once, whenever its range is fetched: the stored file goes now.
    expect(removed).toEqual([expect.objectContaining({ ids: [expect.any(String)], softDeleted: true })]);
  });

  it('removes a hard-deleted row of the same frame by id, and fetches only the tombstone', () => {
    handleStreamChange(change({ action: 'delete', rows: [row(8, { actorId: 'user-b' }), row(0, { subjectId: 'att-gone', seq: null })] }));

    expect(enqueueRange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ afterSeq: 7, untilSeq: 8 }));
    expect(invalidatedDetailIds()).toEqual(['att-gone']);
  });
});

describe('a frame past the row cap', () => {
  const ids = (count: number) => Array.from({ length: count }, (_, index) => `att-${index}`);

  it('fetches the range of a create or update', () => {
    handleStreamChange(change({ rows: [], overflow: { afterSeq: 40, untilSeq: 90, subjectIds: ids(25) } }));

    expect(enqueueRange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ afterSeq: 40, untilSeq: 90 }));
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it('clears each of 25 deleted rows it names by id; past the id bound it refetches the lists and drops the details below the channel', () => {
    const removed: RemovedRows[] = [];
    const stop = onRowsRemoved((event) => void removed.push(event));

    handleStreamChange(change({ action: 'delete', rows: [], overflow: { afterSeq: null, untilSeq: null, subjectIds: ids(25) } }));

    expect(removed).toEqual([{ productType: 'attachment', organizationId: 'org-1', channelId: null, ids: ids(25), softDeleted: false }]);
    expect(invalidatedDetailIds()).toEqual(ids(25));
    expect(invalidateUndelivered).toHaveBeenCalledExactlyOnceWith('attachment', 'org-1', 'org-1', false);

    vi.clearAllMocks();
    handleStreamChange(change({ action: 'delete', rows: [], overflow: { afterSeq: null, untilSeq: null, subjectIds: null } }));
    stop();

    expect(removed).toHaveLength(1);
    expect(invalidateQueries).not.toHaveBeenCalled();
    expect(invalidateUndelivered).toHaveBeenCalledExactlyOnceWith('attachment', 'org-1', 'org-1', true);
    // The frame names no channel: the call falls back to the organization.
    expect(removeEntityDetailsBelow).toHaveBeenCalledExactlyOnceWith('attachment', 'org-1');
  });

  it('drops each row a move-out names by id from the cache, and past the id bound every detail below the old home', () => {
    handleStreamChange(change({ action: 'moveOut', rows: [], overflow: { afterSeq: null, untilSeq: null, subjectIds: ids(30) } }));

    expect(dropRows).toHaveBeenCalledExactlyOnceWith({ productType: 'attachment', organizationId: 'org-1' }, ids(30));
    expect(invalidateUndelivered).not.toHaveBeenCalled();
    expect(enqueueRange).not.toHaveBeenCalled();

    // The reader lost these rows: none of their details may stay on the device.
    handleStreamChange(
      change({ action: 'moveOut', channelId: 'old-home', rows: [], overflow: { afterSeq: null, untilSeq: null, subjectIds: null } }),
    );
    expect(removeEntityDetailsBelow).toHaveBeenCalledExactlyOnceWith('attachment', 'old-home');
    expect(dropRows).toHaveBeenCalledTimes(1);
  });
});

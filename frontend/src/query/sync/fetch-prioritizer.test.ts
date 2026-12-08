import '~/query/tests/query-client-env';
import { QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { registerEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { syncStore } from '~/query/sync/sync-store';

// Mock the boundaries: fetch/invalidate, tiers, propagation, router.
const fetchRangeAndPatch = vi.fn();
const invalidateEntityListForOrg = vi.fn();
vi.mock('~/query/sync/cache-ops', () => ({
  fetchRangeAndPatch: (...a: unknown[]) => fetchRangeAndPatch(...a),
  invalidateEntityListForOrg: (...a: unknown[]) => invalidateEntityListForOrg(...a),
}));
const getSyncTier = vi.fn();
vi.mock('~/query/sync/on-screen', () => ({ getSyncTier: (...a: unknown[]) => getSyncTier(...a), isPathOnScreen: () => false }));
const patchEmbeddingHosts = vi.fn();
vi.mock('~/query/lists/embedding-hosts', () => ({
  patchEmbeddingHosts: (...a: unknown[]) => patchEmbeddingHosts(...a),
}));
vi.mock('~/query/writes/stx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/query/writes/stx')>()),
  sourceId: 'test-client',
}));
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ subscribe: vi.fn(), state: { matches: [] } }) }));

// Node test env has no document: stubbed before query-client loads, installListeners wires the promote-on-observe path.
const documentListeners = new Map<string, () => void>();
vi.stubGlobal('document', { addEventListener: (type: string, listener: () => void) => documentListeners.set(type, listener), hidden: false });

const { queryClient } = await import('~/query/query-client');
const { enqueueRange, flushAllNow, resetFetchPrioritizer } = await import('~/query/sync/fetch-prioritizer');
const { onRowsMissed, onSyncedRows } = await import('~/query/sync/sync-events');

const background = { min: 2_000, max: 30_000 };
const onScreen = { min: 0, max: 0 };

const base = { productType: 'attachment' as const, organizationId: 'org-1', tenantId: 'tenant-1', path: 'org-1', hasCreates: false };
const cursor = () => syncStore.getState().getCursor('org-1', 'attachment');

describe('fetch-prioritizer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    registerEntityQueryKeys(createEntityKeys('attachment'));
    syncStore.getState().reset();
    // reachedSeq Infinity = full delivery (reaches any untilSeq) unless a test overrides it.
    fetchRangeAndPatch.mockResolvedValue({ status: 'ok', items: [], reachedSeq: Number.POSITIVE_INFINITY });
    getSyncTier.mockReturnValue(background);
  });

  afterEach(() => {
    resetFetchPrioritizer();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('reads a range from the cursor catchup keeps and settles one that came back short as one it could not fetch: rows patched, lists marked, cursor moved on', async () => {
    const syncedRows = vi.fn();
    const off = onSyncedRows(syncedRows);
    // Catchup left the organization's cursor at 3.
    syncStore.getState().moveCursor('org-1', 'attachment', 3);

    // Seqs 4 and 5 were never notified, and the fetch delivers only up to 5 of the promised 7: the row at 7 changed again since.
    const items = [{ id: 'a5' }];
    fetchRangeAndPatch.mockResolvedValue({ status: 'ok', items, reachedSeq: 5 });
    enqueueRange({ ...base, afterSeq: 5, untilSeq: 7 });
    await flushAllNow();
    off();

    expect(fetchRangeAndPatch.mock.calls[0][3]).toEqual({ afterSeq: 3, untilSeq: 7 });
    expect(syncStore.getState().getCursor('org-1', 'attachment')).toBe(7);
    expect(invalidateEntityListForOrg).toHaveBeenCalledOnce();
    expect(syncedRows).toHaveBeenCalledExactlyOnceWith({ productType: 'attachment', organizationId: 'org-1', rows: items });

    // The row's next change names its new position, and its range starts where the cursor moved to.
    fetchRangeAndPatch.mockResolvedValue({ status: 'ok', items: [], reachedSeq: 9 });
    enqueueRange({ ...base, afterSeq: 8, untilSeq: 9 });
    await flushAllNow();

    expect(fetchRangeAndPatch.mock.calls[1][3]).toEqual({ afterSeq: 7, untilSeq: 9 });
    expect(syncStore.getState().getCursor('org-1', 'attachment')).toBe(9);
    expect(invalidateEntityListForOrg).toHaveBeenCalledOnce();
  });

  // A live read of a row homed below the organization moved only its channel's cursor: every reconnect read the changes since the previous catchup again.
  it('moves the cursor catchup sends with a live range read of a row homed below the organization', async () => {
    syncStore.getState().moveCursor('org-1', 'attachment', 5);

    enqueueRange({ ...base, path: 'org-1/project-9', afterSeq: 6, untilSeq: 7 });
    await flushAllNow();

    expect(fetchRangeAndPatch.mock.calls[0][3]).toEqual({ afterSeq: 5, untilSeq: 7 });
    expect(syncStore.getState().getCatchupViews(['attachment'])).toEqual([{ organizationId: 'org-1', productType: 'attachment', cursor: 7 }]);
  });

  it.each(['overflow', 'error'] as const)(
    'ends a range whose fetch reports %s in one list invalidation, one recount request and a cursor moved on, and publishes no rows',
    async (status) => {
      const syncedRows = vi.fn();
      const undelivered = vi.fn();
      const offSynced = onSyncedRows(syncedRows);
      const offUndelivered = onRowsMissed(undelivered);
      fetchRangeAndPatch.mockResolvedValue({ status, items: [] });
      enqueueRange({ ...base, afterSeq: 0, untilSeq: 9, hasCreates: true });

      // One attempt per flush: a failing fetch is retried before it falls back, so the range cannot loop.
      for (let attempt = 0; attempt < 3; attempt++) await flushAllNow();
      offSynced();
      offUndelivered();

      expect(invalidateEntityListForOrg).toHaveBeenCalledOnce();
      expect(syncStore.getState().getCursor('org-1', 'attachment')).toBe(9);
      expect(syncedRows).not.toHaveBeenCalled();
      // The range held a create: the seen module recounts on this event.
      expect(undelivered).toHaveBeenCalledExactlyOnceWith({ productTypes: ['attachment'] });
    },
  );

  it('keeps one range read in flight per product type and organization: changes announced during it join one read from the cursor it moved to', async () => {
    getSyncTier.mockReturnValue(onScreen);
    syncStore.getState().moveCursor('org-1', 'attachment', 3);
    fetchRangeAndPatch.mockImplementation(async (_type, _organizationId, _tenantId, range: { untilSeq: number }) => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { status: 'ok', items: [], reachedSeq: range.untilSeq };
    });

    enqueueRange({ ...base, afterSeq: 3, untilSeq: 4 });
    await vi.advanceTimersByTimeAsync(30);
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 5 });
    await vi.advanceTimersByTimeAsync(30);
    enqueueRange({ ...base, afterSeq: 5, untilSeq: 6 });
    await vi.advanceTimersByTimeAsync(300);

    expect(fetchRangeAndPatch.mock.calls.map((call) => call[3])).toEqual([
      { afterSeq: 3, untilSeq: 4 },
      { afterSeq: 4, untilSeq: 6 },
    ]);
    expect(cursor()).toBe(6);
  });

  it('reads a view on screen in a hidden tab on the background tier, and at once when the tab is shown', async () => {
    // A hidden tab gives its views on screen the background tier.
    enqueueRange({ ...base, afterSeq: 3, untilSeq: 5 });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchRangeAndPatch).not.toHaveBeenCalled();

    getSyncTier.mockReturnValue(onScreen);
    documentListeners.get('visibilitychange')?.();
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchRangeAndPatch).toHaveBeenCalledOnce();
  });

  it('publishes fetched rows once per merged flush (no endpoint recount)', async () => {
    const syncedRows = vi.fn();
    const undelivered = vi.fn();
    const offSynced = onSyncedRows(syncedRows);
    const offUndelivered = onRowsMissed(undelivered);
    const items = [{ id: 'a1' }, { id: 'a2' }];
    fetchRangeAndPatch.mockResolvedValue({ status: 'ok', items });
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 6, hasCreates: true });
    enqueueRange({ ...base, afterSeq: 6, untilSeq: 9, hasCreates: true });

    await flushAllNow();
    offSynced();
    offUndelivered();

    expect(syncedRows).toHaveBeenCalledTimes(1);
    expect(syncedRows).toHaveBeenCalledWith({ productType: 'attachment', organizationId: 'org-1', rows: items });
    expect(undelivered).not.toHaveBeenCalled();
  });

  it('fires collected propagation hints after the flush', async () => {
    const hint = { embeddedProductType: 'label', update: ['l1'], remove: [] };
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 6, propagation: hint as never });

    await flushAllNow();

    expect(patchEmbeddingHosts).toHaveBeenCalledWith(hint);
  });

  it('skips ranges the client already has (untilSeq <= caught-up)', async () => {
    syncStore.getState().moveCursor('org-1', 'attachment', 10);
    enqueueRange({ ...base, afterSeq: 7, untilSeq: 10 });

    await vi.advanceTimersByTimeAsync(60_000);

    expect(fetchRangeAndPatch).not.toHaveBeenCalled();
  });

  it('flushes a pending channel view when its channel gains an observer (catch-up-on-open without navigation)', async () => {
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 8 }); // background tier: waits for the spread slot
    expect(fetchRangeAndPatch).not.toHaveBeenCalled();

    // The channel view's view mounts: its list query gains an observer and the tier turns live.
    getSyncTier.mockReturnValue(onScreen);
    const observer = new QueryObserver(queryClient, { queryKey: ['attachment', 'list', 'org-1'], queryFn: async () => [] });
    const unsubscribe = observer.subscribe(() => {});

    await vi.advanceTimersByTimeAsync(0);

    expect(fetchRangeAndPatch).toHaveBeenCalledTimes(1);
    expect(fetchRangeAndPatch.mock.calls[0][3]).toEqual({ afterSeq: 4, untilSeq: 8 });

    unsubscribe();
    queryClient.clear();
  });
});

// review:unreviewed

import '~/query/tests/query-client-env';
import { QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { registerEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { catchupLanes, cursorOf, keepOrgs, resetSyncCheckpoint, setCursor } from '~/query/sync/sync-store';

// Mock the boundaries: the range fetch, tiers, propagation, router.
const fetchRange = vi.fn();
vi.mock('~/query/sync/cache-ops', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/query/sync/cache-ops')>()),
  fetchRange: (...a: unknown[]) => fetchRange(...a),
}));
/** The ranges read, in order. */
const rangesFetched = () => fetchRange.mock.calls.map(([{ afterSeq, untilSeq }]) => ({ afterSeq, untilSeq }));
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

// The node environment has no document: the stub lets `installListeners` add the promote-on-observe path.
const documentListeners = new Map<string, () => void>();
vi.stubGlobal('document', { addEventListener: (type: string, listener: () => void) => documentListeners.set(type, listener), hidden: false });

const { queryClient } = await import('~/query/query-client');
const { enqueueRange, flushAllNow, resetFetchPrioritizer } = await import('~/query/sync/fetch-prioritizer');
const { onRowsMissed, onSyncedRows } = await import('~/query/sync/sync-events');

const background = { min: 2_000, max: 30_000 };
const onScreen = { min: 0, max: 0 };

const base = { productType: 'attachment' as const, organizationId: 'org-1', tenantId: 'tenant-1', path: 'org-1', hasCreates: false };
const cursor = () => cursorOf({ organizationId: 'org-1', productType: 'attachment' });
const listKey = ['attachment', 'list', 'org-1'];
/** Caches a list fetched just now, which is fresh. */
const cacheList = () => queryClient.setQueryData(listKey, { results: [], totalSize: 0 });
const isListInvalidated = () => queryClient.getQueryState(listKey)?.isInvalidated;

describe('fetch-prioritizer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    registerEntityQueryKeys(createEntityKeys('attachment'));
    resetSyncCheckpoint();
    keepOrgs(new Set(['org-1']));
    fetchRange.mockResolvedValue({ status: 'ok', rows: [], complete: true });
    getSyncTier.mockReturnValue(background);
  });

  afterEach(() => {
    resetFetchPrioritizer();
    queryClient.clear();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('reads a range from the cursor catchup keeps and settles one that came back short as one it could not fetch: rows patched, lists invalidated, cursor moved on', async () => {
    const syncedRows = vi.fn();
    const off = onSyncedRows(syncedRows);
    // Catchup left the organization's cursor at 3.
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 3);

    // Seqs 4 and 5 were never announced, and the fetch reaches only 5 of the promised 7: the row at 7 changed again.
    const rows = [{ id: 'a5' }];
    fetchRange.mockResolvedValue({ status: 'ok', rows, complete: false });
    cacheList();
    enqueueRange({ ...base, afterSeq: 5, untilSeq: 7 });
    await flushAllNow();
    off();

    expect(rangesFetched()[0]).toEqual({ afterSeq: 3, untilSeq: 7 });
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(7);
    expect(isListInvalidated()).toBe(true);
    expect(syncedRows).toHaveBeenCalledExactlyOnceWith({ productType: 'attachment', organizationId: 'org-1', rows });

    // The row's next change names its new position, and its range starts where the cursor moved to.
    fetchRange.mockResolvedValue({ status: 'ok', rows: [], complete: true });
    cacheList();
    enqueueRange({ ...base, afterSeq: 8, untilSeq: 9 });
    await flushAllNow();

    expect(rangesFetched()[1]).toEqual({ afterSeq: 7, untilSeq: 9 });
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(9);
    expect(isListInvalidated()).toBe(false);
  });

  // A live read of a row homed in a channel moved only its channel's cursor: reconnects read the changes again.
  it('moves the cursor catchup sends with a live range fetch of a row homed below the organization', async () => {
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 5);

    enqueueRange({ ...base, path: 'org-1/project-9', afterSeq: 6, untilSeq: 7 });
    await flushAllNow();

    expect(rangesFetched()[0]).toEqual({ afterSeq: 5, untilSeq: 7 });
    expect(catchupLanes(['attachment'])).toEqual([{ organizationId: 'org-1', productType: 'attachment', cursor: 7 }]);
  });

  it.each(['overflow', 'error'] as const)(
    'ends a range whose fetch reports %s in invalidated lists, one recount request and a cursor moved on, and emits no rows',
    async (status) => {
      const syncedRows = vi.fn();
      const undelivered = vi.fn();
      const offSynced = onSyncedRows(syncedRows);
      const offUndelivered = onRowsMissed(undelivered);
      fetchRange.mockResolvedValue({ status, rows: [], complete: false });
      setCursor({ organizationId: 'org-1', productType: 'attachment' }, 0);
      cacheList();
      enqueueRange({ ...base, afterSeq: 0, untilSeq: 9, hasCreates: true });

      // One attempt per flush: a failing fetch is retried before it falls back, so the range cannot loop.
      for (let attempt = 0; attempt < 3; attempt++) await flushAllNow();
      offSynced();
      offUndelivered();

      expect(isListInvalidated()).toBe(true);
      expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(9);
      expect(syncedRows).not.toHaveBeenCalled();
      // The range held a create: the seen module recounts on this event.
      expect(undelivered).toHaveBeenCalledExactlyOnceWith({ productTypes: ['attachment'] });
    },
  );

  it('keeps one range fetch in flight per product type and organization: changes announced during it join one fetch from the cursor it moved to', async () => {
    getSyncTier.mockReturnValue(onScreen);
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 3);
    fetchRange.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { status: 'ok', rows: [], complete: true };
    });

    enqueueRange({ ...base, afterSeq: 3, untilSeq: 4 });
    await vi.advanceTimersByTimeAsync(30);
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 5 });
    await vi.advanceTimersByTimeAsync(30);
    enqueueRange({ ...base, afterSeq: 5, untilSeq: 6 });
    await vi.advanceTimersByTimeAsync(300);

    expect(rangesFetched()).toEqual([
      { afterSeq: 3, untilSeq: 4 },
      { afterSeq: 4, untilSeq: 6 },
    ]);
    expect(cursor()).toBe(6);
  });

  it('reads a lane on screen in a hidden tab on the background tier, and at once when the tab is shown', async () => {
    // A hidden browser tab gives its lanes on screen the background tier.
    enqueueRange({ ...base, afterSeq: 3, untilSeq: 5 });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchRange).not.toHaveBeenCalled();

    getSyncTier.mockReturnValue(onScreen);
    documentListeners.get('visibilitychange')?.();
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchRange).toHaveBeenCalledOnce();
  });

  it('emits fetched rows once per merged flush (no endpoint recount)', async () => {
    const syncedRows = vi.fn();
    const undelivered = vi.fn();
    const offSynced = onSyncedRows(syncedRows);
    const offUndelivered = onRowsMissed(undelivered);
    const rows = [{ id: 'a1' }, { id: 'a2' }];
    fetchRange.mockResolvedValue({ status: 'ok', rows, complete: true });
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 6, hasCreates: true });
    enqueueRange({ ...base, afterSeq: 6, untilSeq: 9, hasCreates: true });

    await flushAllNow();
    offSynced();
    offUndelivered();

    expect(syncedRows).toHaveBeenCalledTimes(1);
    expect(syncedRows).toHaveBeenCalledWith({ productType: 'attachment', organizationId: 'org-1', rows });
    expect(undelivered).not.toHaveBeenCalled();
  });

  it('fires collected propagation hints after the flush', async () => {
    const hint = { embeddedProductType: 'label', update: ['l1'], remove: [] };
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 6, propagation: hint as never });

    await flushAllNow();

    expect(patchEmbeddingHosts).toHaveBeenCalledWith(hint);
  });

  it('skips ranges the client already has (untilSeq <= caught-up)', async () => {
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 10);
    enqueueRange({ ...base, afterSeq: 7, untilSeq: 10 });

    await vi.advanceTimersByTimeAsync(60_000);

    expect(fetchRange).not.toHaveBeenCalled();
  });

  it('flushes a pending lane when its channel gains an observer (catch-up-on-open without navigation)', async () => {
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 8 }); // background tier: waits for the spread moment
    expect(fetchRange).not.toHaveBeenCalled();

    // The channel view mounts: its list query gains an observer and the tier turns live.
    getSyncTier.mockReturnValue(onScreen);
    const observer = new QueryObserver(queryClient, { queryKey: ['attachment', 'list', 'org-1'], queryFn: async () => [] });
    const unsubscribe = observer.subscribe(() => {});

    await vi.advanceTimersByTimeAsync(0);

    expect(fetchRange).toHaveBeenCalledTimes(1);
    expect(rangesFetched()[0]).toEqual({ afterSeq: 4, untilSeq: 8 });

    unsubscribe();
    queryClient.clear();
  });
});

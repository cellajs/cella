// review:unreviewed

import '~/query/tests/query-client-env';
import { QueryObserver } from '@tanstack/react-query';
import { hierarchy } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { registerEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { catchupLanes, cursorOf, keepOrgs, resetSyncCheckpoint, setCursor } from '~/query/sync/sync-store';

// Mock the boundaries: the range fetch, tiers, router.
const fetchRange = vi.fn();
vi.mock('~/query/sync/sync-cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/query/sync/sync-cache')>()),
  fetchRange: (...a: unknown[]) => fetchRange(...a),
}));
/** The ranges read, in order. */
const rangesFetched = () => fetchRange.mock.calls.map(([{ afterSeq, untilSeq }]) => ({ afterSeq, untilSeq }));
const getSyncTier = vi.fn();
vi.mock('~/query/sync/on-screen', () => ({
  backgroundTierMs: { min: 2_000, max: 30_000 },
  getSyncTier: (...a: unknown[]) => getSyncTier(...a),
  isPathOnScreen: () => false,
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

const base = { productType: 'attachment' as const, organizationId: 'org-1', path: 'org-1', hasCreates: false };
const orgHome = hierarchy.resolveAncestorIdsAt('attachment', 'organization', { id: 'org-1' });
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
    fetchRange.mockResolvedValue([]);
    getSyncTier.mockReturnValue(background);
  });

  afterEach(() => {
    resetFetchPrioritizer();
    queryClient.clear();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('starts a range at the cursor catchup keeps and settles it: rows patched, lists fresh, cursor moved on', async () => {
    const syncedRows = vi.fn();
    const off = onSyncedRows(syncedRows);
    // Catchup left the organization's cursor at 3.
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 3);

    // Seqs 4 and 5 were never announced, and the row at 7 is not this user's to read.
    const rows = [{ ...orgHome, id: 'a5', organizationId: 'org-1' }];
    fetchRange.mockResolvedValue(rows);
    cacheList();
    enqueueRange({ ...base, afterSeq: 5, untilSeq: 7 });
    await flushAllNow();
    off();

    expect(rangesFetched()).toEqual([{ afterSeq: 3, untilSeq: 7 }]);
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(7);
    expect(isListInvalidated()).toBe(false);
    expect(syncedRows).toHaveBeenCalledExactlyOnceWith({ productType: 'attachment', organizationId: 'org-1', rows });
  });

  // A live read of a row homed in a channel moved only its channel's cursor: reconnects read the changes again.
  it('moves the cursor catchup sends with a live range fetch of a row homed below the organization', async () => {
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 5);

    enqueueRange({ ...base, path: 'org-1/project-9', afterSeq: 6, untilSeq: 7 });
    await flushAllNow();

    expect(rangesFetched()[0]).toEqual({ afterSeq: 5, untilSeq: 7 });
    expect(catchupLanes(['attachment'])).toEqual([{ organizationId: 'org-1', productType: 'attachment', cursor: 7 }]);
  });

  it.each([
    ['returns null', async () => null],
    ['keeps failing', () => Promise.reject(new Error('network down'))],
  ])('ends a range whose fetch %s in invalidated lists, one recount request and a cursor moved on, and emits no rows', async (_case, fetch) => {
    const syncedRows = vi.fn();
    const undelivered = vi.fn();
    const offSynced = onSyncedRows(syncedRows);
    const offUndelivered = onRowsMissed(undelivered);
    fetchRange.mockImplementation(fetch);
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
  });

  it('keeps one range fetch in flight per product type and organization: changes announced during it join one fetch from the cursor it moved to', async () => {
    getSyncTier.mockReturnValue(onScreen);
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 3);
    fetchRange.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return [];
    });

    // A frame to one reader has no window, and its lane no pace.
    enqueueRange({ ...base, afterSeq: 3, untilSeq: 4, jitterWindow: 0 });
    await vi.advanceTimersByTimeAsync(30);
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 5, jitterWindow: 0 });
    await vi.advanceTimersByTimeAsync(30);
    enqueueRange({ ...base, afterSeq: 5, untilSeq: 6, jitterWindow: 0 });
    await vi.advanceTimersByTimeAsync(300);

    expect(rangesFetched()).toEqual([
      { afterSeq: 3, untilSeq: 4 },
      { afterSeq: 4, untilSeq: 6 },
    ]);
    expect(cursor()).toBe(6);
  });

  // The server sizes a frame's `jitterWindow` for readers who read a lane again about a tenth of it later.
  it('reads a first change on screen at once, and the next one between half and one and a half tenths of the jitter window later', async () => {
    getSyncTier.mockReturnValue(onScreen);
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 3);

    enqueueRange({ ...base, afterSeq: 3, untilSeq: 4, jitterWindow: 20_000 });
    await vi.advanceTimersByTimeAsync(0);
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 5, jitterWindow: 20_000 });
    await vi.advanceTimersByTimeAsync(999);
    expect(rangesFetched()).toEqual([{ afterSeq: 3, untilSeq: 4 }]);

    await vi.advanceTimersByTimeAsync(2_001);
    expect(rangesFetched()).toEqual([
      { afterSeq: 3, untilSeq: 4 },
      { afterSeq: 4, untilSeq: 5 },
    ]);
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
    const rows = [
      { ...orgHome, id: 'a1', organizationId: 'org-1' },
      { ...orgHome, id: 'a2', organizationId: 'org-1' },
    ];
    fetchRange.mockResolvedValue(rows);
    enqueueRange({ ...base, afterSeq: 4, untilSeq: 6, hasCreates: true });
    enqueueRange({ ...base, afterSeq: 6, untilSeq: 9, hasCreates: true });

    await flushAllNow();
    offSynced();
    offUndelivered();

    expect(syncedRows).toHaveBeenCalledTimes(1);
    expect(syncedRows).toHaveBeenCalledWith({ productType: 'attachment', organizationId: 'org-1', rows });
    expect(undelivered).not.toHaveBeenCalled();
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

// review:unreviewed

import { QueryObserver } from '@tanstack/react-query';
import type { CatchUpMyStreamResponse, MembershipBase } from 'sdk';
import type { ProductEntityType } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLocalStorage } from '~/query/tests/query-client-env';

vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const roles = actual.createRoleRegistry(['member', 'participant'] as const);
  const hierarchy = actual
    .createEntityHierarchy(roles)
    .organization({ roles: roles.all })
    .channel('project', { parent: 'organization', roles: [roles.member] })
    .product('attachment', { parent: 'project' })
    .build();
  return {
    ...actual,
    appConfig: {
      slug: 'test',
      monitoring: { dsn: '' },
      seenTrackedProductTypes: [],
      productEmbeddings: [{ embeddedProductType: 'label', hostProductType: 'attachment', hostColumn: 'labels' }],
      retention: { deletedDays: 120 },
    },
    hierarchy,
    isSeenTracked: () => false,
  };
});

vi.mock('~/modules/entities/channel-caches', () => ({ invalidateChannelDetails: vi.fn() }));
vi.mock('~/modules/me/memberships-cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/modules/me/memberships-cache')>()),
  refetchMemberships: vi.fn(async () => []),
}));
vi.mock('~/modules/memberships/member-refresh', () => ({ invalidateMemberQueries: vi.fn() }));

vi.mock('~/query/lists/route-organization', () => ({
  getRouteOrganizationId: () => 'org-1',
}));

vi.mock('~/query/sync/on-screen', () => ({
  backgroundTierMs: { min: 2_000, max: 30_000 },
  // Viewing tier by default: a queued range is due at once.
  getSyncTier: vi.fn(() => ({ min: 0, max: 0 })),
  isPathOnScreen: () => true,
}));

// The real fetch prioritizer runs as the single fetch path; only its outward boundaries are mocked.
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ subscribe: vi.fn(), state: { matches: [] } }) }));

stubLocalStorage();

const { createEntityKeys, createProductKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys, rangeChunkSize } = await import('~/query/lists/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const {
  catchupLanes,
  cursorOf,
  generationOf,
  resetSyncCheckpoint,
  restoreSyncCheckpoint,
  setCursor,
  setGeneration,
  setLastMove,
  setSignalCounter,
  signalCounterOf,
  syncStore,
} = await import('~/query/sync/sync-store');
const { getSyncTier } = await import('~/query/sync/on-screen');
const { enqueueRange, flushAllNow, resetFetchPrioritizer } = await import('~/query/sync/fetch-prioritizer');
const { declareLanesFromMemberships, handleStreamCatchup } = await import('~/query/sync/catchup');
const { refetchMemberships } = await import('~/modules/me/memberships-cache');
const { meKeys } = await import('~/modules/me/query');
const { handleStreamSignal } = await import('~/query/sync/stream-signals');
const { defineFrontendModule } = await import('~/lib/module');

const channelDeleted = vi.fn();
defineFrontendModule({
  name: 'catchup-test',
  maintainer: 'cella',
  packages: ['frontend'],
  description: 'Hears channel.deleted',
  signals: { 'channel.deleted': channelDeleted },
});

// The fetch prioritizer holds module state, cleared between tests.
afterEach(() => resetFetchPrioritizer());
// A device that caught up before, unless a case starts from a new store.
beforeEach(() => syncStore.setState({ caughtUpAt: Date.now() }));

const rangeRequest = (afterSeq: number, untilSeq: number) => ({
  organizationId: 'org-1',
  query: { afterSeq, untilSeq, maxPageSize: rangeChunkSize },
});

/** Processes a response and the ranges it queued. */
const catchUp = async (response: CatchUpMyStreamResponse) => {
  await handleStreamCatchup(response);
  await flushAllNow();
};

const okLaneResponse = (frontier: number): CatchUpMyStreamResponse => ({
  organizations: {},
  lanes: [{ organizationId: 'org-1', productType: 'attachment', frontier }],
});

const observeList = (queryKey: readonly unknown[]) => {
  const listFetch = vi.fn(async () => ({ results: [], totalSize: 0 }));
  const unsubscribe = new QueryObserver(queryClient, { queryKey, queryFn: listFetch, staleTime: Number.POSITIVE_INFINITY }).subscribe(() => {});
  return { listFetch, unsubscribe };
};

// Labels exist only in the mocked config's embeddings, hence the cast.
const labelLane = { organizationId: 'org-1', productType: 'label' as ProductEntityType };
const labelKeys = createProductKeys<Record<string, never>>(labelLane.productType);
const attachmentKeys = createEntityKeys<Record<string, never>>('attachment');
const label = (id: string, name: string, seq: number) => ({ id, organizationId: 'org-1', name, seq, updatedAt: `2026-01-0${seq}` });
const hostList = (...labels: ReturnType<typeof label>[]) => ({ results: [{ id: 'att-1', organizationId: 'org-1', labels }], totalSize: 1 });

describe('catchup processor (lane-driven)', () => {
  afterEach(() => {
    queryClient.clear();
    resetSyncCheckpoint();
    vi.clearAllMocks();
  });

  it('fetches the gap of the tab that processes the response: a follower behind the leader reads from its own cursor', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({
      results: [{ id: 'attachment-1', organizationId: 'org-1', projectId: null, name: 'fresh', seq: 6 }],
      totalSize: 1,
    }));
    registerEntityQueryKeys(keys, rangeFetch);
    const staleList = { results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'stale' }], totalSize: 1 };
    const response = okLaneResponse(6);

    // The leader was at 5 when it sent the request this responds to.
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 5);
    queryClient.setQueryData(keys.list.org('org-1'), staleList);
    await catchUp(response);
    expect(rangeFetch).toHaveBeenLastCalledWith(rangeRequest(5, 6));

    // A follower's store and cache: it missed more than the leader did, and the same response is all it gets.
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 2);
    queryClient.setQueryData(keys.list.org('org-1'), staleList);
    await catchUp(response);

    expect(rangeFetch).toHaveBeenLastCalledWith(rangeRequest(2, 6));
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(6);
    expect(queryClient.getQueryData(keys.list.org('org-1'))).toMatchObject({ results: [{ id: 'attachment-1', name: 'fresh' }] });
  });

  // A cascaded delete gets no seq: a range fetch never reaches a frontier row that left with its channel.
  it('must not hold the cursor at a frontier no fetch can deliver: the next catchup fetches nothing', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({ results: [{ id: 'attachment-6', organizationId: 'org-1', projectId: null, seq: 6 }], totalSize: 1 }));
    registerEntityQueryKeys(keys, rangeFetch);
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 4);
    queryClient.setQueryData(keys.list.org('org-1'), { results: [], totalSize: 0 });

    await catchUp(okLaneResponse(9));
    await catchUp(okLaneResponse(9));

    expect(rangeFetch).toHaveBeenCalledExactlyOnceWith(rangeRequest(4, 9));
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(9);
    expect(queryClient.getQueryState(keys.list.org('org-1'))?.isInvalidated).toBe(false);
  });

  it('a first connection refetches a list that was read before its stream was live and stores the frontier, from which the next one reads', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({
      results: [{ id: 'attachment-1', organizationId: 'org-1', projectId: null, name: 'renamed', seq: 43 }],
      totalSize: 1,
    }));
    registerEntityQueryKeys(keys, rangeFetch);
    // A new profile whose route loader read before the subscription: the frontier cannot vouch for its rows.
    resetSyncCheckpoint();
    queryClient.setQueryData(keys.list.org('org-1'), { results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'loaded' }], totalSize: 1 });

    await handleStreamCatchup(okLaneResponse(42));

    expect(rangeFetch).not.toHaveBeenCalled();
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(42);
    expect(queryClient.getQueryState(keys.list.org('org-1'))?.isInvalidated).toBe(true);

    // The reload's catchup.
    await catchUp(okLaneResponse(43));

    expect(rangeFetch).toHaveBeenCalledExactlyOnceWith(rangeRequest(42, 43));
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(43);
  });

  // A later range moves the cursor past a move this browser tab never heard of.
  it('invalidates a lane whose cursor is at the frontier when its last move is not the stored one, and only once per move', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({ results: [], totalSize: 0 }));
    registerEntityQueryKeys(keys, rangeFetch);
    const lane = { organizationId: 'org-1', productType: 'attachment' } as const;
    const isInvalidated = () => queryClient.getQueryState(keys.list.org('org-1'))?.isInvalidated;
    const movedLaneResponse: CatchUpMyStreamResponse = {
      organizations: {},
      lanes: [{ ...lane, frontier: 9, lastMoveSeq: 8 }],
    };
    setLastMove(lane, 5);
    setCursor(lane, 9);
    queryClient.setQueryData(keys.list.org('org-1'), { results: [], totalSize: 0 });

    await handleStreamCatchup(movedLaneResponse);

    expect(isInvalidated()).toBe(true);
    expect(cursorOf(lane)).toBe(9);

    // The refetch of the list settles it.
    queryClient.setQueryData(keys.list.org('org-1'), { results: [], totalSize: 0 });
    await handleStreamCatchup(movedLaneResponse);

    expect(isInvalidated()).toBe(false);
    expect(rangeFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['a cursor but no cached list to fetch a range for', 4],
    ['no cursor', undefined],
  ])('refetches the hosts of an embedded lane with %s: no range brings the rows they copied', async (_lane, cursor) => {
    registerEntityQueryKeys(labelKeys, vi.fn());
    registerEntityQueryKeys(attachmentKeys, vi.fn());
    if (cursor !== undefined) setCursor(labelLane, cursor);
    // The host's copy of the label and the label's detail, both from before the rename.
    queryClient.setQueryData(attachmentKeys.list.org('org-1'), hostList(label('label-1', 'old', 3)));
    queryClient.setQueryData(labelKeys.detail.byId('label-1'), label('label-1', 'old', 3));

    await handleStreamCatchup({ organizations: {}, lanes: [{ ...labelLane, frontier: 9 }] });

    expect(cursorOf(labelLane)).toBe(9);
    expect(queryClient.getQueryState(attachmentKeys.list.org('org-1'))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(labelKeys.detail.byId('label-1'))?.isInvalidated).toBe(true);
  });
});

describe('catchup after the server rebuilt its sync counters', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    queryClient.clear();
    resetSyncCheckpoint();
    vi.clearAllMocks();
  });

  const rebuiltResponse = { ...okLaneResponse(12), organizations: { 'org-1': { signals: {}, generation: 2, jitterWindow: 10_000 } } };

  const startOnOldCounters = () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({ results: [], totalSize: 0 }));
    registerEntityQueryKeys(keys, rangeFetch);
    setGeneration('org-1', 1);
    // Sequence values restart after a rebuild: 40 says nothing about the sync counters the frontier 12 belongs to.
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 40);
    queryClient.setQueryData(keys.list.org('org-1'), { results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'stale' }], totalSize: 1 });
    queryClient.setQueryData(keys.detail.byId('attachment-1'), { id: 'attachment-1', organizationId: 'org-1', name: 'stale' });
    return { keys, rangeFetch, ...observeList(keys.list.org('org-1')) };
  };

  it('must not fetch a range from a cursor of the old sync counters: it refetches what is cached once, at its share of the spread, and takes the frontier as its cursor', async () => {
    const { keys, rangeFetch, listFetch, unsubscribe } = startOnOldCounters();
    // Still waiting in the background when the reset runs.
    vi.mocked(getSyncTier).mockReturnValueOnce({ min: 8_000, max: 8_000 });
    enqueueRange({
      productType: 'attachment',
      organizationId: 'org-1',
      path: 'org-1',
      afterSeq: 40,
      untilSeq: 45,
      hasCreates: false,
    });

    void handleStreamCatchup(rebuiltResponse);
    // Every client hears of the rebuild at once: none resets before its share of the spread.
    await vi.advanceTimersByTimeAsync(4_999);
    expect(listFetch).not.toHaveBeenCalled();
    expect(generationOf('org-1')).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(listFetch).toHaveBeenCalledOnce();
    expect(rangeFetch).not.toHaveBeenCalled();
    expect(generationOf('org-1')).toBe(2);
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(12);
    expect(queryClient.getQueryState(keys.detail.byId('attachment-1'))?.isInvalidated).toBe(true);
    unsubscribe();
  });

  it('refetches once: the next catchup of the same sync counters repeats nothing', async () => {
    const { listFetch, unsubscribe } = startOnOldCounters();

    void handleStreamCatchup(rebuiltResponse);
    // A follower hears it from its own catchup and from the leader.
    void handleStreamCatchup(rebuiltResponse);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(listFetch).toHaveBeenCalledOnce();

    void handleStreamCatchup(rebuiltResponse);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(listFetch).toHaveBeenCalledOnce();
    unsubscribe();
  });
});

describe('catchup after the device was away longer than the activity window', () => {
  afterEach(() => {
    vi.useRealTimers();
    queryClient.clear();
    resetSyncCheckpoint();
    vi.clearAllMocks();
  });

  // The server removes tombstones past the deleted-items period: a range from a cursor that old can miss deletes.
  it('must not fetch a range from its old cursor: it refetches what is cached once, at once, and takes the frontier as its cursor', async () => {
    vi.useFakeTimers();
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({ results: [], totalSize: 0 }));
    registerEntityQueryKeys(keys, rangeFetch);
    setGeneration('org-1', 1);
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 40);
    syncStore.setState({ caughtUpAt: Date.now() });
    queryClient.setQueryData(keys.list.org('org-1'), { results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'stale' }], totalSize: 1 });
    const { listFetch, unsubscribe } = observeList(keys.list.org('org-1'));

    vi.setSystemTime(Date.now() + 91 * 24 * 60 * 60 * 1000);
    await handleStreamCatchup(okLaneResponse(52));
    await vi.advanceTimersByTimeAsync(0);
    expect(listFetch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(listFetch).toHaveBeenCalledOnce();
    expect(rangeFetch).not.toHaveBeenCalled();
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(52);
    unsubscribe();
  });
});

describe('catchup → fetch prioritizer fold', () => {
  afterEach(() => {
    queryClient.clear();
    resetSyncCheckpoint();
    vi.clearAllMocks();
  });

  /** Two labels a host copied, and a range that renames one and deletes the other. */
  const missLabelChanges = (duringFetch = () => {}) => {
    const rangeFetch = vi.fn(async () => {
      duringFetch();
      return { results: [label('label-1', 'renamed', 8), { ...label('label-2', 'gone', 9), deletedAt: '2026-01-09' }], totalSize: 2 };
    });
    registerEntityQueryKeys(labelKeys, rangeFetch);
    registerEntityQueryKeys(attachmentKeys, vi.fn());
    setCursor(labelLane, 4);
    const labels = [label('label-1', 'old', 3), label('label-2', 'gone', 4)];
    queryClient.setQueryData(labelKeys.list.org('org-1'), { results: labels, totalSize: 2 });
    queryClient.setQueryData(attachmentKeys.list.org('org-1'), hostList(...labels));
    return rangeFetch;
  };
  const catchUpLabels = () => handleStreamCatchup({ organizations: {}, lanes: [{ ...labelLane, frontier: 9 }] });
  const hostCopies = () =>
    queryClient.getQueryData<ReturnType<typeof hostList>>(attachmentKeys.list.org('org-1'))?.results[0].labels.map(({ name }) => name);

  it("holds a background org's catchup to its flush: the range fetch, the cursor and the copies in the hosts all wait for it", async () => {
    vi.mocked(getSyncTier).mockReturnValue({ min: 2000, max: 30_000 });
    const rangeFetch = missLabelChanges();

    await catchUpLabels();
    expect(rangeFetch).not.toHaveBeenCalled();
    expect(hostCopies()).toEqual(['old', 'gone']);
    expect(cursorOf(labelLane)).toBe(4);

    await flushAllNow();
    expect(rangeFetch).toHaveBeenCalledExactlyOnceWith(rangeRequest(4, 9));
    expect(hostCopies()).toEqual(['renamed']);
    expect(cursorOf(labelLane)).toBe(9);
  });

  it('must not put the fetched row in the hosts of a viewing org while an own edit of it that began during the fetch is pending', async () => {
    vi.mocked(getSyncTier).mockReturnValue({ min: 0, max: 0 });
    missLabelChanges(() => {
      const edit = queryClient.getMutationCache().build(queryClient, { mutationKey: labelKeys.update, mutationFn: () => new Promise(() => {}) });
      void edit.execute({ id: 'label-1', ops: { name: 'own edit' } });
      const edited = [label('label-1', 'own edit', 3), label('label-2', 'gone', 4)];
      queryClient.setQueryData(labelKeys.list.org('org-1'), { results: edited, totalSize: 2 });
      queryClient.setQueryData(attachmentKeys.list.org('org-1'), hostList(...edited));
    });

    await catchUpLabels();
    await flushAllNow();

    expect(hostCopies()).toEqual(['own edit']);
    expect(cursorOf(labelLane)).toBe(9);
  });
});

describe('a durable signal heard live', () => {
  afterEach(() => {
    queryClient.clear();
    resetSyncCheckpoint();
    vi.clearAllMocks();
  });

  const signalsResponse = (counter: number, generation = 1): CatchUpMyStreamResponse => ({
    organizations: { 'org-1': { signals: { 'channel.deleted': counter }, generation, jitterWindow: 0 } },
    lanes: [],
  });
  const deleted = { type: 'channel.deleted', organizationId: 'org-1', subjectId: 'project-5' };

  it('must not hide one missed across a stream break: the next catchup still runs it', async () => {
    setSignalCounter('org-1', 'channel.deleted', 3);

    // Change 4 went out while the stream was down; 5 arrives on the new stream.
    handleStreamSignal(deleted);
    await handleStreamCatchup(signalsResponse(5));

    expect(channelDeleted.mock.calls).toEqual([
      [deleted, { missed: false }],
      [{ type: 'channel.deleted', organizationId: 'org-1', subjectId: null }, { missed: true }],
    ]);
    expect(signalCounterOf('org-1', 'channel.deleted')).toBe(5);
  });

  it('must not hide one after the sync counters were rebuilt, whose new count reaches the stored counter by coincidence', async () => {
    vi.useFakeTimers();
    setGeneration('org-1', 1);
    setSignalCounter('org-1', 'channel.deleted', 5);

    await handleStreamCatchup(signalsResponse(5, 2));
    vi.useRealTimers();

    expect(channelDeleted).toHaveBeenCalledExactlyOnceWith({ type: 'channel.deleted', organizationId: 'org-1', subjectId: null }, { missed: true });
  });
});

describe('catchup processor: a new generation', () => {
  /** The node environment has no document: a stand-in reports the browser tab's `document.hidden`. */
  const tab = (() => {
    const listeners = new Set<() => void>();
    const doc = {
      hidden: false,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    };
    return {
      doc,
      hide: () => {
        doc.hidden = true;
      },
      show: () => {
        doc.hidden = false;
        for (const listener of [...listeners]) listener();
      },
    };
  })();

  beforeEach(() => {
    vi.stubGlobal('document', tab.doc);
    tab.doc.hidden = false;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    queryClient.clear();
    resetSyncCheckpoint();
  });

  const generationResponse = (generation: number, jitterWindow: number): CatchUpMyStreamResponse => ({
    organizations: { 'org-1': { signals: {}, generation, jitterWindow }, 'org-2': { signals: {}, generation, jitterWindow } },
    lanes: [],
  });

  it('in a hidden tab invalidates every synced list and fetches nothing until the tab is shown, and then the viewed organization alone', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    registerEntityQueryKeys(
      keys,
      vi.fn(async () => ({ results: [], totalSize: 0 })),
    );
    const viewed = observeList(keys.list.org('org-1'));
    const other = observeList(keys.list.org('org-2'));
    await vi.waitFor(() => expect(viewed.listFetch).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(other.listFetch).toHaveBeenCalledOnce());
    for (const organizationId of ['org-1', 'org-2']) setGeneration(organizationId, 1);
    tab.hide();

    await handleStreamCatchup(generationResponse(2, 0));
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(queryClient.getQueryState(keys.list.org('org-1'))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.list.org('org-2'))?.isInvalidated).toBe(true);
    expect(viewed.listFetch).toHaveBeenCalledOnce();
    expect(other.listFetch).toHaveBeenCalledOnce();

    tab.show();
    await vi.waitFor(() => expect(viewed.listFetch).toHaveBeenCalledTimes(2));
    expect(other.listFetch).toHaveBeenCalledOnce();
    viewed.unsubscribe();
    other.unsubscribe();
  });

  // A sign-out or a new stream ends the wait: the store may hold the checkpoint of the next user by then.
  it('must not reset a store after the stream it came from closed during the wait', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    setGeneration('org-1', 1);
    const stream = new AbortController();

    const caughtUp = handleStreamCatchup(generationResponse(2, 20_000), stream.signal);
    stream.abort();
    await expect(caughtUp).rejects.toBe(stream.signal.reason);
    await vi.advanceTimersByTimeAsync(20_000);

    expect(generationOf('org-1')).toBe(1);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('must not touch an organization that was not rebuilt: its list, its cursor and its queued range stay, and its window delays nothing', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({ results: [], totalSize: 0 }));
    registerEntityQueryKeys(keys, rangeFetch);
    const other = { organizationId: 'org-2', productType: 'attachment' } as const;
    for (const [organizationId, generation, cursor] of [['org-1', 1, 40] as const, ['org-2', 5, 7] as const]) {
      setGeneration(organizationId, generation);
      setCursor({ organizationId, productType: 'attachment' }, cursor);
      queryClient.setQueryData(keys.list.org(organizationId), { results: [], totalSize: 0 });
      queryClient.setQueryData(keys.detail.byId(`of-${organizationId}`), { id: `of-${organizationId}`, organizationId });
    }
    vi.mocked(getSyncTier).mockReturnValueOnce({ min: 8_000, max: 8_000 });
    enqueueRange({ ...other, path: 'org-2', afterSeq: 7, untilSeq: 9, hasCreates: false });

    await handleStreamCatchup({
      organizations: { 'org-1': { signals: {}, generation: 6, jitterWindow: 0 }, 'org-2': { signals: {}, generation: 5, jitterWindow: 600_000 } },
      lanes: [
        { organizationId: 'org-1', productType: 'attachment', frontier: 12 },
        { ...other, frontier: 7 },
      ],
    });

    const invalidated = (organizationId: string) =>
      [keys.list.org(organizationId), keys.detail.byId(`of-${organizationId}`)].map((key) => queryClient.getQueryState(key)?.isInvalidated);
    expect([invalidated('org-1'), invalidated('org-2')]).toEqual([
      [true, true],
      [false, false],
    ]);
    expect([cursorOf({ organizationId: 'org-1', productType: 'attachment' }), cursorOf(other)]).toEqual([12, 7]);
    expect([generationOf('org-1'), generationOf('org-2')]).toEqual([6, 5]);

    await flushAllNow();
    expect(rangeFetch).toHaveBeenCalledExactlyOnceWith({ ...rangeRequest(7, 9), organizationId: 'org-2' });
    expect(cursorOf(other)).toBe(9);
  });
});

// A range fetch lists only the rows that changed, none of those a role opened or closed while away.
describe('catchup after the roles of this user changed while away', () => {
  const attachments = createEntityKeys<Record<string, never>>('attachment');
  // Test mock: the fields the catchup reads.
  const membership = (organizationId: string, channelId: string, role = 'member') => ({ organizationId, channelId, role }) as MembershipBase;
  const caughtUp = { organizations: {}, lanes: [] };

  const catchUpWith = async (memberships: MembershipBase[]) => {
    queryClient.setQueryData(meKeys.memberships, { results: memberships, totalSize: memberships.length });
    vi.mocked(refetchMemberships).mockResolvedValueOnce(memberships);
    await declareLanesFromMemberships();
    await handleStreamCatchup(caughtUp);
  };
  /** A device whose cached rows were read under `roles`, restored and caught up by a later load. */
  const loadAgain = async (memberships: MembershipBase[]) => {
    const stored = syncStore.getState();
    resetSyncCheckpoint();
    restoreSyncCheckpoint(stored);
    await catchUpWith(memberships);
  };
  const isInvalidated = (organizationId: string) => queryClient.getQueryState(attachments.list.org(organizationId))?.isInvalidated;
  const before = [membership('org-1', 'org-1'), membership('org-1', 'project-1'), membership('org-2', 'org-2')];

  beforeEach(async () => {
    resetSyncCheckpoint();
    registerEntityQueryKeys(attachments);
    await catchUpWith(before);
    for (const organizationId of ['org-1', 'org-2']) queryClient.setQueryData(attachments.list.org(organizationId), { results: [], totalSize: 0 });
  });

  afterEach(() => {
    queryClient.clear();
    resetSyncCheckpoint();
    vi.clearAllMocks();
  });

  it.each([
    ['gained', [...before, membership('org-1', 'project-2')]],
    ['lost', before.filter(({ channelId }) => channelId !== 'project-1')],
    ['lost with the organization', before.filter(({ organizationId }) => organizationId !== 'org-1')],
    ['changed', before.map((held) => (held.channelId === 'project-1' ? membership('org-1', 'project-1', 'admin') : held))],
  ])('invalidates the lists of the organization where a role was %s, and once', async (_change, memberships) => {
    await loadAgain(memberships);
    expect([isInvalidated('org-1'), isInvalidated('org-2')]).toEqual([true, false]);

    queryClient.setQueryData(attachments.list.org('org-1'), { results: [], totalSize: 0 });
    await loadAgain(memberships);
    expect(isInvalidated('org-1')).toBe(false);
  });
});

// The memberships decide the organization lanes of a catchup, whatever the cached ones hold.
describe('declareLanesFromMemberships', () => {
  afterEach(() => {
    queryClient.clear();
    resetSyncCheckpoint();
  });

  // Test mock: the fields the declaration reads.
  const orgMemberships = (...organizationIds: string[]) =>
    organizationIds.map((organizationId) => ({ organizationId, channelId: organizationId }) as MembershipBase);

  it('gives an organization the store has not seen its entry, so the catchup declares its lane', async () => {
    registerEntityQueryKeys(createEntityKeys('attachment'));
    vi.mocked(refetchMemberships).mockResolvedValueOnce(orgMemberships('org-1', 'org-2'));
    // A new client: nothing stored, so a request built now would declare no lane at all.
    expect(catchupLanes(['attachment'])).toEqual([]);

    await declareLanesFromMemberships();

    expect(catchupLanes(['attachment'])).toEqual([
      { organizationId: 'org-1', productType: 'attachment', cursor: 0 },
      { organizationId: 'org-2', productType: 'attachment', cursor: 0 },
    ]);
  });

  it('must not put the cursor of a known organization back', async () => {
    registerEntityQueryKeys(createEntityKeys('attachment'));
    vi.mocked(refetchMemberships).mockResolvedValueOnce(orgMemberships('org-1'));
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 7);

    await declareLanesFromMemberships();

    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(7);
  });
});

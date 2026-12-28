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
    .user()
    .organization({ roles: roles.all })
    .channel('project', { parent: 'organization', roles: [roles.member] })
    .product('attachment', { parent: 'project' })
    .build();
  return {
    ...actual,
    appConfig: {
      slug: 'test',
      channelEntityTypes: hierarchy.channelTypes,
      entityIdColumnKeys: hierarchy.idColumnKeys,
      seenTrackedProductTypes: [],
      productEmbeddings: [{ embeddedProductType: 'label', hostProductType: 'attachment', hostColumn: 'labels' }],
      retention: { deletedDays: 120 },
    },
    hierarchy,
    isChannel: hierarchy.isChannel,
    isProduct: hierarchy.isProduct,
    isSeenTracked: () => false,
  };
});

// The deferral tests assert when propagation runs relative to the delta fetch.
const propagateEmbeddingsSpy = vi.fn();
vi.mock('~/query/lists/embedding-hosts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/query/lists/embedding-hosts')>();
  return {
    ...actual,
    patchEmbeddingHosts: (hint: Parameters<typeof actual.patchEmbeddingHosts>[0]) => {
      propagateEmbeddingsSpy(hint);
      return actual.patchEmbeddingHosts(hint);
    },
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
  // Viewing tier by default: catchup flushes inline.
  getSyncTier: vi.fn(() => ({ min: 0, max: 0 })),
  isPathOnScreen: () => true,
}));

// The real fetch prioritizer runs as the single fetch path; only its outward boundaries are mocked.
vi.mock('~/query/writes/stx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/query/writes/stx')>()),
  sourceId: 'test-source',
}));
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ subscribe: vi.fn(), state: { matches: [] } }) }));

stubLocalStorage();

const { createEntityKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys, rangeChunkSize } = await import('~/query/lists/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const { catchupLanes, cursorOf, resetSyncCheckpoint, restoreSyncCheckpoint, setCursor, setLastMove, setSignalCounter, signalCounterOf, syncStore } =
  await import('~/query/sync/sync-store');
const { isRefetchDue, msUntilRefetch } = await import('~/query/sync/sync-cursor');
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

const okLaneResponse = (frontier: number): CatchUpMyStreamResponse => ({
  organizations: {},
  lanes: [{ organizationId: 'org-1', productType: 'attachment', frontier }],
  generation: 1,
});

const observeList = (queryKey: readonly unknown[]) => {
  const listFetch = vi.fn(async () => ({ results: [], totalSize: 0 }));
  const unsubscribe = new QueryObserver(queryClient, { queryKey, queryFn: listFetch, staleTime: Number.POSITIVE_INFINITY }).subscribe(() => {});
  return { listFetch, unsubscribe };
};

describe('catchup processor (lane-driven)', () => {
  afterEach(() => {
    queryClient.clear();
    resetSyncCheckpoint();
    vi.clearAllMocks();
  });

  it('fetches the gap of the tab that processes the response: a follower behind the leader reads from its own cursor', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({
      results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'fresh', seq: 6 }],
      totalSize: 1,
    }));
    registerEntityQueryKeys(keys, rangeFetch);
    const staleList = { results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'stale' }], totalSize: 1 };
    const response = okLaneResponse(6);

    // The leader was at 5 when it sent the request this responds to.
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 5);
    queryClient.setQueryData(keys.list.org('org-1'), staleList);
    await handleStreamCatchup(response);
    expect(rangeFetch).toHaveBeenLastCalledWith(rangeRequest(5, 6));

    // A follower's store and cache: it missed more than the leader did, and the same response is all it gets.
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 2);
    queryClient.setQueryData(keys.list.org('org-1'), staleList);
    await handleStreamCatchup(response);

    expect(rangeFetch).toHaveBeenLastCalledWith(rangeRequest(2, 6));
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(6);
    expect(queryClient.getQueryData(keys.list.org('org-1'))).toMatchObject({ results: [{ id: 'attachment-1', name: 'fresh' }] });
  });

  // A cascaded delete gets no seq: a range fetch never reaches a frontier row that left with its channel.
  it('must not hold the cursor at a frontier no fetch can deliver: the next catchup fetches nothing', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({ results: [{ id: 'attachment-6', organizationId: 'org-1', seq: 6 }], totalSize: 1 }));
    registerEntityQueryKeys(keys, rangeFetch);
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 4);
    queryClient.setQueryData(keys.list.org('org-1'), { results: [], totalSize: 0 });

    await handleStreamCatchup(okLaneResponse(9));
    await handleStreamCatchup(okLaneResponse(9));

    expect(rangeFetch).toHaveBeenCalledExactlyOnceWith(rangeRequest(4, 9));
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(9);
    expect(queryClient.getQueryState(keys.list.org('org-1'))?.isInvalidated).toBe(false);
  });

  it('a first connection refetches a list that was read before its stream was live and stores the frontier, from which the next one reads', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({ results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'renamed', seq: 43 }], totalSize: 1 }));
    registerEntityQueryKeys(keys, rangeFetch);
    // A new profile whose route loader read before the subscription: the frontier cannot vouch for its rows.
    resetSyncCheckpoint();
    queryClient.setQueryData(keys.list.org('org-1'), { results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'loaded' }], totalSize: 1 });

    await handleStreamCatchup(okLaneResponse(42));

    expect(rangeFetch).not.toHaveBeenCalled();
    expect(refetchMemberships).not.toHaveBeenCalled();
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(42);
    expect(queryClient.getQueryState(keys.list.org('org-1'))?.isInvalidated).toBe(true);

    // The reload's catchup.
    await handleStreamCatchup(okLaneResponse(43));

    expect(rangeFetch).toHaveBeenCalledExactlyOnceWith(rangeRequest(42, 43));
    expect(refetchMemberships).toHaveBeenCalledOnce();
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
      generation: 1,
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

  it('refetches the hosts of the rows an embedding hint lists when the lane has no cached list to fetch a range for', async () => {
    // Labels exist only in the mocked config's embeddings, hence the cast.
    const label = 'label' as ProductEntityType;
    const labelKeys = createEntityKeys<Record<string, never>>(label);
    const attachmentKeys = createEntityKeys<Record<string, never>>('attachment');
    registerEntityQueryKeys(labelKeys, vi.fn());
    registerEntityQueryKeys(attachmentKeys, vi.fn());
    setCursor({ organizationId: 'org-1', productType: label }, 4);
    // The host's copy of the label and the label's detail, both from before the rename.
    queryClient.setQueryData(attachmentKeys.list.org('org-1'), {
      results: [{ id: 'att-1', organizationId: 'org-1', labels: [{ id: 'label-1', name: 'old' }] }],
      totalSize: 1,
    });
    queryClient.setQueryData(labelKeys.detail.byId('label-1'), { id: 'label-1', organizationId: 'org-1', name: 'old' });

    await handleStreamCatchup({
      organizations: { 'org-1': { signals: {}, propagation: [{ embeddedProductType: label, update: ['label-1'], remove: [] }] } },
      lanes: [{ organizationId: 'org-1', productType: label, frontier: 9 }],
      generation: 1,
    });

    expect(cursorOf({ organizationId: 'org-1', productType: label })).toBe(9);
    // Nothing fetched the renamed label and no range past the moved cursor lists it: its copies are invalidated here.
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

  const startOnOldCounters = () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({ results: [], totalSize: 0 }));
    registerEntityQueryKeys(keys, rangeFetch);
    syncStore.setState({ generation: 1 });
    // Sequence values restart after a rebuild: 40 says nothing about the sync counters the frontier 12 belongs to.
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 40);
    queryClient.setQueryData(keys.list.org('org-1'), { results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'stale' }], totalSize: 1 });
    queryClient.setQueryData(keys.detail.byId('attachment-1'), { id: 'attachment-1', organizationId: 'org-1', name: 'stale' });
    return { keys, rangeFetch, ...observeList(keys.list.org('org-1')) };
  };

  it('must not fetch a range from a cursor of the old sync counters: it refetches what is cached once, at its share of the spread, and takes the frontier as its cursor', async () => {
    const { keys, rangeFetch, listFetch, unsubscribe } = startOnOldCounters();
    enqueueRange({
      productType: 'attachment',
      organizationId: 'org-1',
      path: 'org-1',
      afterSeq: 40,
      untilSeq: 45,
      hasCreates: false,
    });

    await handleStreamCatchup({ ...okLaneResponse(12), organizations: { 'org-1': { signals: {}, jitterWindow: 10_000 } }, generation: 2 });
    // Every client hears of the rebuild at once: none refetches before its share of the spread.
    await vi.advanceTimersByTimeAsync(4_999);
    expect(listFetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(listFetch).toHaveBeenCalledOnce();
    expect(rangeFetch).not.toHaveBeenCalled();
    expect(syncStore.getState().generation).toBe(2);
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(12);
    expect(queryClient.getQueryState(keys.detail.byId('attachment-1'))?.isInvalidated).toBe(true);
    unsubscribe();
  });

  it('refetches once: the next catchup of the same sync counters repeats nothing', async () => {
    const { listFetch, unsubscribe } = startOnOldCounters();
    const response = { ...okLaneResponse(12), organizations: { 'org-1': { signals: {}, jitterWindow: 10_000 } }, generation: 2 };

    await handleStreamCatchup(response);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(listFetch).toHaveBeenCalledOnce();

    await handleStreamCatchup(response);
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
    syncStore.setState({ generation: 1 });
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 40);
    syncStore.setState({ caughtUpAt: Date.now() });
    queryClient.setQueryData(keys.list.org('org-1'), { results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'stale' }], totalSize: 1 });
    const { listFetch, unsubscribe } = observeList(keys.list.org('org-1'));

    vi.setSystemTime(Date.now() + 91 * 24 * 60 * 60 * 1000);
    await handleStreamCatchup({ ...okLaneResponse(52), generation: 1 });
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

  it("holds a background org's catchup to its flush: the range fetch, the cursor and the propagation hint all wait for it", async () => {
    const { getSyncTier } = await import('~/query/sync/on-screen');
    vi.mocked(getSyncTier).mockReturnValue({ min: 2000, max: 30_000 });

    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({ results: [{ id: 'att-1', organizationId: 'org-1', seq: 9 }], totalSize: 1 }));
    registerEntityQueryKeys(keys, rangeFetch);

    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 4);
    queryClient.setQueryData(keys.list.org('org-1'), { results: [], totalSize: 0 });

    const hint = { embeddedProductType: 'attachment', update: ['host-1'], remove: [] };
    const response = { ...okLaneResponse(9), organizations: { 'org-1': { signals: {}, propagation: [hint] } } } as CatchUpMyStreamResponse;
    await handleStreamCatchup(response);

    // The hint waits for the range that carries the fresh embedded rows, and the cursor for their ingestion.
    expect(rangeFetch).not.toHaveBeenCalled();
    expect(propagateEmbeddingsSpy).not.toHaveBeenCalled();
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(4);

    await flushAllNow();
    expect(rangeFetch).toHaveBeenCalledExactlyOnceWith(rangeRequest(4, 9));
    expect(propagateEmbeddingsSpy).toHaveBeenCalledExactlyOnceWith(hint);
    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(9);
  });

  it('propagates at once for a viewing org, whose delta fetch was awaited inline', async () => {
    const { getSyncTier } = await import('~/query/sync/on-screen');
    vi.mocked(getSyncTier).mockReturnValue({ min: 0, max: 0 });

    const keys = createEntityKeys<Record<string, never>>('attachment');
    const rangeFetch = vi.fn(async () => ({ results: [{ id: 'att-1', organizationId: 'org-1', seq: 9 }], totalSize: 1 }));
    registerEntityQueryKeys(keys, rangeFetch);

    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 4);
    queryClient.setQueryData(keys.list.org('org-1'), { results: [], totalSize: 0 });

    const hint = { embeddedProductType: 'attachment', update: ['host-1'], remove: [] };
    const response = { ...okLaneResponse(9), organizations: { 'org-1': { signals: {}, propagation: [hint] } } } as CatchUpMyStreamResponse;
    await handleStreamCatchup(response);

    expect(rangeFetch).toHaveBeenCalledTimes(1);
    expect(propagateEmbeddingsSpy).toHaveBeenCalledTimes(1);
  });
});

describe('a durable signal heard live', () => {
  afterEach(() => {
    queryClient.clear();
    resetSyncCheckpoint();
    vi.clearAllMocks();
  });

  const signalsResponse = (counter: number): CatchUpMyStreamResponse => ({
    organizations: { 'org-1': { signals: { 'channel.deleted': counter } } },
    lanes: [],
    generation: 1,
  });
  const deleted = (counter: number) => ({ type: 'channel.deleted', organizationId: 'org-1', subjectId: `project-${counter}`, counter });

  it('is not run again at the next catchup', async () => {
    setSignalCounter('org-1', 'channel.deleted', 3);

    handleStreamSignal(deleted(4));
    await handleStreamCatchup(signalsResponse(4));

    expect(channelDeleted).toHaveBeenCalledExactlyOnceWith(deleted(4), { missed: false });
  });

  it('must not hide one missed across a stream break: the next catchup still runs it', async () => {
    setSignalCounter('org-1', 'channel.deleted', 3);

    // Counter 4 went out while the stream was down; 5 arrives on the new stream.
    handleStreamSignal(deleted(5));
    await handleStreamCatchup(signalsResponse(5));

    expect(channelDeleted.mock.calls).toEqual([
      [deleted(5), { missed: false }],
      [{ type: 'channel.deleted', organizationId: 'org-1', subjectId: null }, { missed: true }],
    ]);
    expect(signalCounterOf('org-1', 'channel.deleted')).toBe(5);
  });

  it('must not take the counter of one whose live handler threw: the next catchup runs it again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setSignalCounter('org-1', 'channel.deleted', 3);
    channelDeleted.mockImplementationOnce(() => {
      throw new Error('handler failed');
    });

    handleStreamSignal(deleted(4));
    await handleStreamCatchup(signalsResponse(4));

    expect(channelDeleted).toHaveBeenLastCalledWith({ type: 'channel.deleted', organizationId: 'org-1', subjectId: null }, { missed: true });
    vi.mocked(console.error).mockRestore();
  });

  it('must not hide one after the sync counters were rebuilt, whose new count reaches the stored counter by coincidence', async () => {
    vi.useFakeTimers();
    syncStore.setState({ generation: 1 });
    setSignalCounter('org-1', 'channel.deleted', 5);

    await handleStreamCatchup({ ...signalsResponse(5), generation: 2 });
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
    organizations: { 'org-1': { signals: {}, jitterWindow }, 'org-2': { signals: {}, jitterWindow } },
    lanes: [],
    generation,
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
    syncStore.setState({ generation: 1 });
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
    expect(isRefetchDue()).toBe(false);
    viewed.unsubscribe();
    other.unsubscribe();
  });

  it('is due within the window the response carries, never the moment it arrives', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    syncStore.setState({ generation: 1 });

    await handleStreamCatchup(generationResponse(2, 20_000));

    expect(isRefetchDue()).toBe(true);
    expect(msUntilRefetch()).toBe(10_000);
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
});

// A range fetch lists only the rows that changed, none of those a role opened or closed while away.
describe('catchup after the roles of this user changed while away', () => {
  const attachments = createEntityKeys<Record<string, never>>('attachment');
  // Test mock: the fields the catchup reads.
  const membership = (organizationId: string, channelId: string, role = 'member') => ({ organizationId, channelId, role }) as MembershipBase;
  const caughtUp = { organizations: {}, lanes: [], generation: 1 };

  /** A device whose cached rows were read under `roles`, restored and caught up by a later load. */
  const loadAgain = async (memberships: MembershipBase[]) => {
    const stored = syncStore.getState();
    resetSyncCheckpoint();
    restoreSyncCheckpoint(stored);
    // The route loader reads the memberships before the catchup.
    queryClient.setQueryData(meKeys.memberships, { results: memberships, totalSize: memberships.length });
    vi.mocked(refetchMemberships).mockResolvedValueOnce(memberships);
    await handleStreamCatchup(caughtUp);
  };
  const isInvalidated = (organizationId: string) => queryClient.getQueryState(attachments.list.org(organizationId))?.isInvalidated;
  const before = [membership('org-1', 'org-1'), membership('org-1', 'project-1'), membership('org-2', 'org-2')];

  beforeEach(async () => {
    resetSyncCheckpoint();
    registerEntityQueryKeys(attachments);
    queryClient.setQueryData(meKeys.memberships, { results: before, totalSize: before.length });
    declareLanesFromMemberships();
    await handleStreamCatchup(caughtUp);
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
    ['changed', before.map((held) => (held.channelId === 'project-1' ? membership('org-1', 'project-1', 'admin') : held))],
  ])('invalidates the lists of the organization where a role was %s, and once', async (_change, memberships) => {
    await loadAgain(memberships);
    expect([isInvalidated('org-1'), isInvalidated('org-2')]).toEqual([true, false]);

    queryClient.setQueryData(attachments.list.org('org-1'), { results: [], totalSize: 0 });
    await loadAgain(memberships);
    expect(isInvalidated('org-1')).toBe(false);
  });
});

// The cached memberships decide the organization lanes of a first catchup.
describe('declareLanesFromMemberships', () => {
  afterEach(() => {
    queryClient.clear();
    resetSyncCheckpoint();
  });

  const orgMemberships = (...organizationIds: string[]) => ({
    results: organizationIds.map((organizationId) => ({ organizationId, channelId: organizationId })),
    totalSize: organizationIds.length,
  });

  it('gives an organization the store has not seen its entry, so a first catchup declares its lane', () => {
    registerEntityQueryKeys(createEntityKeys('attachment'));
    queryClient.setQueryData(['me', 'memberships'], orgMemberships('org-1', 'org-2'));
    // A new client: nothing stored, so a request built now would declare no lane at all.
    expect(catchupLanes(['attachment'])).toEqual([]);

    declareLanesFromMemberships();

    expect(catchupLanes(['attachment'])).toEqual([
      { organizationId: 'org-1', productType: 'attachment', cursor: 0 },
      { organizationId: 'org-2', productType: 'attachment', cursor: 0 },
    ]);
  });

  it('must not put the cursor of a known organization back', () => {
    registerEntityQueryKeys(createEntityKeys('attachment'));
    queryClient.setQueryData(['me', 'memberships'], orgMemberships('org-1'));
    setCursor({ organizationId: 'org-1', productType: 'attachment' }, 7);

    declareLanesFromMemberships();

    expect(cursorOf({ organizationId: 'org-1', productType: 'attachment' })).toBe(7);
  });
});

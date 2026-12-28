// review:unreviewed

import '~/query/tests/query-client-env';
import type { CatchUpMyStreamResponse, StreamChange, StreamSignal } from 'sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeaderMessage } from '~/query/sync/tab-coordinator';

vi.mock('shared', () => ({ appConfig: { apiUrl: 'http://api.test', slug: 'test' } }));
vi.mock('~/env', () => ({ isDebugMode: false }));
vi.mock('~/lib/monitoring', () => ({ captureHandledError: vi.fn() }));
vi.mock('~/query/sync/sync-store', () => ({ catchupLanes: () => [] }));
vi.mock('~/query/lists/entity-query-registry', () => ({ getRegisteredProductEntityTypes: () => [] }));

// Each case imports a new page: the hoisted mocks hand every page these same functions.
const sink = vi.hoisted(() => ({
  catchUpMyStream: vi.fn(),
  handleStreamCatchup: vi.fn((_response: CatchUpMyStreamResponse) => Promise.resolve()),
  handleStreamChange: vi.fn(),
  handleStreamSignal: vi.fn(),
  setSyncHealth: vi.fn(),
}));
vi.mock('sdk', () => ({ catchUpMyStream: sink.catchUpMyStream }));
vi.mock('~/query/sync/catchup', () => ({ declareLanesFromMemberships: vi.fn(), handleStreamCatchup: sink.handleStreamCatchup }));
vi.mock('~/query/sync/stream-changes', () => ({ handleStreamChange: sink.handleStreamChange }));
vi.mock('~/query/sync/stream-signals', () => ({ handleStreamSignal: sink.handleStreamSignal }));
vi.mock('~/query/lists/sync-stale-state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/query/lists/sync-stale-state')>()),
  setSyncHealth: sink.setSyncHealth,
}));

const tabs = vi.hoisted(() => {
  const state = { isLeader: true };
  const subscribers = new Set<(state: { isLeader: boolean }) => void>();
  let handler: ((message: LeaderMessage) => void) | null = null;
  return {
    initTabCoordinator: vi.fn(() => Promise.resolve()),
    postToFollowers: vi.fn<(message: LeaderMessage) => void>(),
    onLeaderMessage: (fn: (message: LeaderMessage) => void) => {
      handler = fn;
    },
    /** Hands this browser tab a message the leader posted. */
    receive: (message: LeaderMessage) => handler?.(message),
    isLeader: () => state.isLeader,
    store: {
      getState: () => ({ isLeader: state.isLeader }),
      subscribe: (fn: (state: { isLeader: boolean }) => void) => {
        subscribers.add(fn);
        return () => subscribers.delete(fn);
      },
    },
    setLeader: (next: boolean) => {
      state.isLeader = next;
      for (const fn of subscribers) fn({ isLeader: next });
    },
    reset: () => {
      state.isLeader = true;
      subscribers.clear();
    },
  };
});
vi.mock('~/query/sync/tab-coordinator', () => ({
  initTabCoordinator: tabs.initTabCoordinator,
  onLeaderMessage: tabs.onLeaderMessage,
  postToFollowers: tabs.postToFollowers,
}));
vi.mock('~/query/sync/tab-coordinator-store', () => ({ isLeader: tabs.isLeader, tabCoordinatorStore: tabs.store }));

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;

  url: string;
  readyState = FakeEventSource.OPEN;
  onopen: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private readonly listeners = new Map<string, Array<(e: MessageEvent) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  emit(type: string, data = '') {
    for (const fn of this.listeners.get(type) ?? []) fn({ data } as MessageEvent);
  }

  /** The browser hands a server `error` MessageEvent to the `error` listeners, then to `onerror`. */
  emitServerError(code: string) {
    const event = new MessageEvent('error', { data: JSON.stringify({ code, message: code }) });
    for (const fn of this.listeners.get('error') ?? []) fn(event);
    this.onerror?.(event);
  }

  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
}

vi.stubGlobal('EventSource', FakeEventSource);
vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), visibilityState: 'visible' });

/** Flush pending microtasks so awaited catchup continuations run. */
const tick = () => new Promise((r) => setTimeout(r, 0));

const catchupResponse: CatchUpMyStreamResponse = { organizations: {}, lanes: [], generation: 3 };
const catchupAtOnce = () => Promise.resolve(catchupResponse);

const changeFrame = (organizationId: string): StreamChange => ({
  action: 'update',
  productType: 'attachment',
  organizationId,
  channelId: null,
  path: organizationId,
  rows: [],
  overflow: null,
  jitterWindow: null,
  propagation: null,
});

const posted = (type: LeaderMessage['type']) => tabs.postToFollowers.mock.calls.flatMap(([message]) => (message.type === type ? [message] : []));

let current: { disconnect: () => void } | undefined;

/** A new page's stream manager; each catchup request waits for `resolveCatchup` unless `catchup` resolves it. */
async function createHarness(catchup?: () => Promise<CatchUpMyStreamResponse>) {
  vi.resetModules();
  const { streamManager: manager } = await import('~/query/sync/stream-manager');
  current = manager;
  const order: string[] = [];
  let resolveCatchup: (() => void) | undefined;

  sink.catchUpMyStream.mockImplementation(
    catchup ??
      (() =>
        new Promise<CatchUpMyStreamResponse>((resolve) => {
          order.push('catchup-start');
          resolveCatchup = () => {
            order.push('catchup-done');
            resolve(catchupResponse);
          };
        })),
  );
  sink.handleStreamChange.mockImplementation((change: StreamChange) => order.push(`process:${change.organizationId}`));

  return {
    manager,
    order,
    resolveCatchup: () => resolveCatchup?.(),
    get es() {
      return FakeEventSource.instances.at(-1) as FakeEventSource;
    },
  };
}

beforeEach(() => {
  FakeEventSource.instances = [];
  tabs.reset();
});

afterEach(() => {
  current?.disconnect();
  current = undefined;
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('StreamManager subscribe-then-snapshot', () => {
  it('applies a change committed while catchup reads once, after the catchup: the stream opens first and catchup starts at its offset', async () => {
    const h = await createHarness();
    await h.manager.connect();

    expect(FakeEventSource.instances).toHaveLength(1);
    expect(h.order).toEqual([]); // catchup waits for the server offset

    h.es.emit('offset');
    // Committed between the catchup read and its response: must buffer, not process.
    h.es.emit('change', JSON.stringify(changeFrame('a1')));
    expect(h.order).toEqual(['catchup-start']);

    h.resolveCatchup();
    await tick();

    expect(h.order).toEqual(['catchup-start', 'catchup-done', 'process:a1']);
    expect(h.manager.store.getState().status).toBe('live');
  });

  it('covers a burst that overflows the buffer with one more catchup read, and ends the cycle when that read overflows as well', async () => {
    /** Connects through a catchup whose first `bursts` reads each see more changes arrive than the buffer holds. */
    const connectThroughBursts = async (bursts: number) => {
      let reads = 0;
      const h = await createHarness(() => {
        reads++;
        if (reads <= bursts) for (let i = 0; i < 501; i++) h.es.emit('change', JSON.stringify(changeFrame(`r${reads}-${i}`)));
        return catchupAtOnce();
      });
      await h.manager.connect();
      h.es.emit('offset');
      await tick();
      return { h, reads };
    };

    // The dropped batch is covered by the second catchup read.
    const once = await connectThroughBursts(1);
    expect(once.reads).toBe(2);
    expect(sink.handleStreamChange).not.toHaveBeenCalled();
    expect(once.h.manager.store.getState().status).toBe('live');
    once.h.manager.disconnect();

    // A burst that outlasts the second read ends the cycle, and no third read follows.
    const twice = await connectThroughBursts(2);
    expect(twice.reads).toBe(2);
    expect(twice.h.manager.store.getState().status).toBe('error');
    expect(twice.h.es.readyState).toBe(FakeEventSource.CLOSED);
  });
});

describe('StreamManager leader promotion', () => {
  it('opens an SSE when a broadcast-only follower is promoted to leader', async () => {
    tabs.setLeader(false);
    const h = await createHarness();

    await h.manager.connect();

    // Follower parks in broadcast-only 'live' with no SSE.
    expect(FakeEventSource.instances).toHaveLength(0);
    expect(h.manager.store.getState().status).toBe('live');

    // Leader tab closes: the Web Lock transfers and this tab is promoted.
    tabs.setLeader(true);
    await tick();

    // Regression: the promoted tab must open a real SSE, not early-return on the stale 'live' state.
    expect(FakeEventSource.instances).toHaveLength(1);

    // The promoted tab goes through catchup to a live state backed by its own SSE.
    h.es.emit('offset');
    h.resolveCatchup();
    await tick();

    expect(h.manager.store.getState().status).toBe('live');
  });
});

/** Longest first reconnect delay: the initial backoff plus the full jitter. */
const firstReconnectMs = 7_000;

describe('StreamManager server-sent errors', () => {
  const closedByServer = async (code: string) => {
    vi.useFakeTimers();
    const h = await createHarness();
    await h.manager.connect();
    const closed = h.es;
    closed.emitServerError(code);
    expect(closed.readyState).toBe(FakeEventSource.CLOSED);
    return h;
  };

  it.each(['session_replaced', 'access_changed'])('reconnects after %s: the browser still holds a session', async (code) => {
    const h = await closedByServer(code);

    await vi.advanceTimersByTimeAsync(firstReconnectMs);

    expect(FakeEventSource.instances).toHaveLength(2);
    expect(h.es.readyState).toBe(FakeEventSource.OPEN);
  });

  it('stays closed after unauthorized: the session is gone, and the next request signs the user out', async () => {
    const h = await closedByServer('unauthorized');

    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(FakeEventSource.instances).toHaveLength(1);
    expect(h.manager.store.getState().status).toBe('error');
  });
});

describe('StreamManager silence watchdog', () => {
  beforeEach(() => vi.useFakeTimers());

  /** The server writes a `ping` event this often. */
  const keepaliveMs = 30_000;
  /** The watchdog's limit: 2.5 keepalive intervals. */
  const silenceMs = 75_000;

  const liveStream = async () => {
    const h = await createHarness(catchupAtOnce);
    await h.manager.connect();
    h.es.emit('offset');
    await vi.advanceTimersByTimeAsync(0);
    expect(h.manager.store.getState().status).toBe('live');
    return h;
  };

  it('fails a stream that brings no event for 75 seconds and reconnects after the backoff, while a ping or a change keeps it open', async () => {
    const h = await liveStream();
    const stream = h.es;

    // The server's keepalive holds it open for minutes.
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(keepaliveMs);
      stream.emit('ping', '');
    }
    // A change counts as well: the 75 seconds run from it, not from the last ping.
    await vi.advanceTimersByTimeAsync(60_000);
    stream.emit('change', JSON.stringify({ id: 'a1' }));

    await vi.advanceTimersByTimeAsync(silenceMs - 1);
    expect(stream.readyState).toBe(FakeEventSource.OPEN);
    expect(h.manager.store.getState().status).toBe('live');

    await vi.advanceTimersByTimeAsync(1);
    expect(stream.readyState).toBe(FakeEventSource.CLOSED);
    expect(h.manager.store.getState().status).toBe('error');

    await vi.advanceTimersByTimeAsync(firstReconnectMs);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(h.es.readyState).toBe(FakeEventSource.OPEN);
  });
});

describe('a catchup response, from the leader to its follower tabs', () => {
  it('is passed on by the leader before it processes the response itself', async () => {
    const h = await createHarness(catchupAtOnce);

    await h.manager.connect();
    h.es.emit('offset');
    await tick();

    expect(posted('catchup')).toEqual([{ type: 'catchup', response: catchupResponse }]);
    expect(sink.handleStreamCatchup).toHaveBeenCalledExactlyOnceWith(catchupResponse);
    const postedAt = tabs.postToFollowers.mock.calls.findIndex(([message]) => message.type === 'catchup');
    expect(tabs.postToFollowers.mock.invocationCallOrder[postedAt]).toBeLessThan(sink.handleStreamCatchup.mock.invocationCallOrder[0]);
    expect(h.manager.store.getState().status).toBe('live');
  });

  // A browser tab back from a public page while another led read what it missed only at a later frame of the same lane.
  it('is processed by a follower, which runs one catchup of its own when it connects', async () => {
    tabs.setLeader(false);
    const h = await createHarness(catchupAtOnce);
    await h.manager.connect();
    await tick();

    expect(sink.catchUpMyStream).toHaveBeenCalledOnce();
    expect(sink.handleStreamCatchup).toHaveBeenCalledExactlyOnceWith(catchupResponse);

    tabs.receive({ type: 'catchup', response: catchupResponse });
    await tick();

    expect(sink.handleStreamCatchup).toHaveBeenCalledTimes(2);
    expect(sink.catchUpMyStream).toHaveBeenCalledOnce();
    expect(FakeEventSource.instances).toHaveLength(0);
    // A follower passes nothing on: the leader told every tab.
    expect(posted('catchup')).toEqual([]);
  });

  // A follower whose request failed kept the rows it had, with no later read of what it missed.
  it.each(['request', 'processing'])('is asked for again by a follower after a failure of the %s, once the backoff ended', async (failing) => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    tabs.setLeader(false);
    const h = await createHarness(catchupAtOnce);
    if (failing === 'request') sink.catchUpMyStream.mockRejectedValueOnce(new Error('Failed to fetch'));
    else sink.handleStreamCatchup.mockRejectedValueOnce(new Error('Failed to fetch'));
    await h.manager.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.manager.store.getState().status).toBe('error');

    await vi.advanceTimersByTimeAsync(60_000);

    expect(sink.catchUpMyStream).toHaveBeenCalledTimes(2);
    expect(h.manager.store.getState().status).toBe('live');
  });
});

describe('StreamManager changes and signals in follower tabs', () => {
  const change = changeFrame('org-1');
  const signal: StreamSignal = { type: 'notification.read', organizationId: null, subjectId: null };

  it('passes a change on when the leader applies it: one that arrived during catchup follows the catchup response', async () => {
    const h = await createHarness();
    await h.manager.connect();
    h.es.emit('offset');

    h.es.emit('change', JSON.stringify(changeFrame('a1')));
    expect(posted('stream-change')).toEqual([]);

    h.resolveCatchup();
    await tick();
    expect(posted('stream-change')).toEqual([{ type: 'stream-change', change: changeFrame('a1') }]);

    h.es.emit('change', JSON.stringify(changeFrame('b1')));
    expect(posted('stream-change').at(-1)).toEqual({ type: 'stream-change', change: changeFrame('b1') });
    const frames = tabs.postToFollowers.mock.calls.flatMap(([message]) => (message.type === 'sync-health' ? [] : [message.type]));
    expect(frames).toEqual(['catchup', 'stream-change', 'stream-change']);
    expect(h.order).toEqual(['catchup-start', 'catchup-done', 'process:a1', 'process:b1']);
  });

  it('applies what the leader posted while it follows, and nothing once the tab left the app', async () => {
    tabs.setLeader(false);
    const h = await createHarness();
    await h.manager.connect();

    tabs.receive({ type: 'stream-change', change });
    tabs.receive({ type: 'stream-signal', signal });
    expect(sink.handleStreamChange).toHaveBeenCalledExactlyOnceWith(change);
    expect(sink.handleStreamSignal).toHaveBeenCalledExactlyOnceWith(signal);

    // A public page disconnects the stream: the browser tab keeps its channel, and takes no frame or response from it.
    h.manager.disconnect();
    tabs.receive({ type: 'stream-change', change });
    tabs.receive({ type: 'stream-signal', signal });
    tabs.receive({ type: 'catchup', response: catchupResponse });
    await tick();

    expect(sink.handleStreamChange).toHaveBeenCalledOnce();
    expect(sink.handleStreamSignal).toHaveBeenCalledOnce();
    expect(sink.handleStreamCatchup).not.toHaveBeenCalled();
  });
});

describe('the health of live delivery', () => {
  const connectLive = async () => {
    const h = await createHarness(catchupAtOnce);
    await h.manager.connect();
    h.es.emit('offset');
    await tick();
    return h.es;
  };
  const lastHealthPosted = () => posted('sync-health').at(-1);

  it('takes from a ping that CDC is away, and from a later one that it is back', async () => {
    const stream = await connectLive();

    stream.emit('ping', 'cdc_away');
    expect(sink.setSyncHealth).toHaveBeenLastCalledWith({ streamHealthy: true, cdcAway: true });
    expect(lastHealthPosted()).toEqual({ type: 'sync-health', health: { streamHealthy: true, cdcAway: true } });

    stream.emit('ping', '');
    expect(sink.setSyncHealth).toHaveBeenLastCalledWith({ streamHealthy: true, cdcAway: false });
    expect(lastHealthPosted()).toEqual({ type: 'sync-health', health: { streamHealthy: true, cdcAway: false } });
  });

  it('tells the follower tabs that the stream failed', async () => {
    const stream = await connectLive();

    stream.emitServerError('internal');

    expect(sink.setSyncHealth).toHaveBeenLastCalledWith({ streamHealthy: false, cdcAway: false });
    expect(lastHealthPosted()).toEqual({ type: 'sync-health', health: { streamHealthy: false, cdcAway: false } });
  });

  it("must not take a follower's own store for the health of a stream: it has none, and takes the leader's word, before it connects and after", async () => {
    tabs.setLeader(false);
    const h = await createHarness();

    tabs.receive({ type: 'sync-health', health: { streamHealthy: false, cdcAway: true } });
    await h.manager.connect();
    expect(h.manager.store.getState().status).toBe('live');

    expect(sink.setSyncHealth).toHaveBeenCalledExactlyOnceWith({ streamHealthy: false, cdcAway: true });

    tabs.receive({ type: 'sync-health', health: { streamHealthy: true, cdcAway: false } });
    expect(sink.setSyncHealth).toHaveBeenLastCalledWith({ streamHealthy: true, cdcAway: false });
    expect(posted('sync-health')).toEqual([]);
  });

  it('says what its own stream shows once a follower leads, whatever it last heard', async () => {
    tabs.setLeader(false);
    const h = await createHarness(catchupAtOnce);
    await h.manager.connect();
    tabs.receive({ type: 'sync-health', health: { streamHealthy: false, cdcAway: true } });

    tabs.setLeader(true);
    await tick();
    h.es.emit('ping', '');

    expect(sink.setSyncHealth).toHaveBeenLastCalledWith({ streamHealthy: true, cdcAway: false });
    expect(lastHealthPosted()).toEqual({ type: 'sync-health', health: { streamHealthy: true, cdcAway: false } });
  });
});

// Stays the last block: its case runs the modules below for real, and they stay unmocked.
describe('a follower whose cursor passed a move it never heard of', () => {
  it('refetches the lane when its catchup returns the move, though a forwarded change moved the cursor to the frontier', async () => {
    vi.doUnmock('shared');
    vi.doUnmock('~/query/lists/entity-query-registry');
    vi.doUnmock('~/query/sync/sync-store');
    vi.doUnmock('~/query/sync/stream-changes');
    vi.doUnmock('~/query/sync/catchup');
    vi.doMock('~/modules/entities/channel-caches', () => ({ invalidateChannelDetails: vi.fn() }));
    vi.doMock('~/modules/me/memberships-cache', () => ({ getCachedMemberships: () => null, refetchMemberships: () => Promise.resolve([]) }));
    vi.doMock('~/routes/-router-instance', () => ({ getRouter: () => ({ subscribe: vi.fn(), state: { matches: [] } }) }));
    vi.doMock('~/query/sync/on-screen', () => ({ getSyncTier: () => ({ min: 0, max: 0 }), isPathOnScreen: () => true }));
    tabs.setLeader(false);
    let respond = (_response: CatchUpMyStreamResponse) => {};
    const h = await createHarness(() => new Promise((resolve) => (respond = resolve)));
    const { cursorOf, setCursor, syncStore } = await import('~/query/sync/sync-store');
    const { createEntityKeys } = await import('~/query/lists/create-query-keys');
    const { registerEntityQueryKeys } = await import('~/query/lists/entity-query-registry');
    const { queryClient } = await import('~/query/query-client');
    const { QueryObserver } = await import('@tanstack/react-query');

    const lane = { organizationId: 'org-1', productType: 'attachment' } as const;
    const keys = createEntityKeys<Record<string, never>>('attachment');
    const edited = { id: 'edited', organizationId: 'org-1', seq: 9 };
    registerEntityQueryKeys(keys, async () => ({ results: [edited], totalSize: 1 }));
    syncStore.setState({ generation: 1, caughtUpAt: Date.now() });
    setCursor(lane, 7);
    const queryKey = keys.list.org('org-1');
    // `moved` left at seq 8, while a public page kept this browser tab from the frames.
    queryClient.setQueryData(queryKey, {
      results: [
        { ...edited, seq: 6 },
        { ...edited, id: 'moved', seq: 5 },
      ],
      totalSize: 2,
    });
    const listFetch = vi.fn(async () => ({ results: [edited], totalSize: 1 }));
    const stop = new QueryObserver(queryClient, { queryKey, queryFn: listFetch, staleTime: Number.POSITIVE_INFINITY }).subscribe(() => {});

    await h.manager.connect();
    expect(h.manager.store.getState().status).toBe('live');
    const row = { subjectId: 'edited', seq: 9, stx: null, actorId: null };
    tabs.receive({ type: 'stream-change', change: { ...changeFrame('org-1'), rows: [row] } });
    await vi.waitFor(() => expect(cursorOf(lane)).toBe(9));
    expect(listFetch).not.toHaveBeenCalled();

    respond({ organizations: {}, lanes: [{ ...lane, frontier: 9, lastMoveSeq: 8 }], generation: 1 });

    await vi.waitFor(() => expect(queryClient.getQueryData(queryKey)).toEqual({ results: [edited], totalSize: 1 }));
    expect(listFetch).toHaveBeenCalledOnce();
    stop();
  });
});

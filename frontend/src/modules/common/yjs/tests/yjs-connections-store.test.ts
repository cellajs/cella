// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { Dexie } from 'dexie';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { NetworkError } from '~/lib/api';

/**
 * Connections with the real store: Yjs documents, the per-user database (fake-indexeddb) and the tab channel. The
 * provider is a stand-in that records what y-websocket would do; yjs-connections.test.ts covers the socket ledger.
 */

// jsdom brings typed arrays of its own realm, while Yjs and fake-indexeddb make Node's. Dexie tells a binary value by
// the global constructor and would copy a Node one as a plain object, so the test runs on one realm, as a browser does.
vi.hoisted(() => {
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer.prototype).constructor;
});

/** The browser socket the provider's WebSocket polyfill extends. */
class FakeSocket {
  static readonly OPEN = 1;
  readonly OPEN = 1;
  readyState = 1;
  send(_data: unknown) {}
  close() {}
}
vi.stubGlobal('WebSocket', FakeSocket);

// A connection types its awareness as y-protocols' class, which this mock replaces: a test reads it back with `as unknown as MockAwareness`.
class MockAwareness {
  setLocalStateField = vi.fn();
  destroy = vi.fn();
}

interface ProviderOpts {
  params: Record<string, string>;
  WebSocketPolyfill: new (url: string) => FakeSocket;
}

class MockProvider {
  params: Record<string, string>;
  synced = false;
  wsconnected = false;
  ws: FakeSocket | null = null;
  /** The document's text as each connect found it: what the handshake's Step1 would carry. */
  textAtConnect: string[] = [];
  messageHandlers: ((encoder: unknown, decoder: unknown, provider: unknown, emitSynced: boolean, type: number) => void)[] = [vi.fn()];
  private socketClass: new (
    url: string,
  ) => FakeSocket;
  private listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  constructor(
    _url: string,
    _room: string,
    readonly doc: Y.Doc,
    opts: ProviderOpts,
  ) {
    this.params = { ...opts.params };
    this.socketClass = opts.WebSocketPolyfill;
    providers.push(this);
  }

  openSocket() {
    this.ws = new this.socketClass('ws://relay');
    this.wsconnected = true;
  }
  /** A sync frame y-websocket sends: a Step1 (0), Step2 (1) or Update (2). */
  sendSync(subtype: number) {
    this.ws?.send(new Uint8Array([0, subtype, 0]));
  }
  on(event: string, cb: (...args: unknown[]) => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(cb);
  }
  off(event: string, cb: (...args: unknown[]) => void) {
    this.listeners.get(event)?.delete(cb);
  }
  emit(event: string, ...args: unknown[]) {
    for (const cb of this.listeners.get(event) ?? []) cb(...args);
  }
  connect = vi.fn(() => {
    this.textAtConnect.push(this.doc.getText('t').toString());
  });
  disconnect = vi.fn();
  destroy = vi.fn();
}
const providers: MockProvider[] = [];

let online = true;
let onlineListener: ((online: boolean) => void) | undefined;
const tokenQuery = vi.fn();
/** Each entity's token as its query holds it, by entity id. */
const tokens = new Map<string, string>();
/** Held open, a load waits for it: a slow disk. */
let loadGate: Promise<void> | null = null;
/** The token watches the connections hold on the query cache. */
const cacheWatches = new Set<(event: { type: string; query: { queryHash: string; state: unknown } }) => void>();
/** A token query's new state, as the query cache reports it to each connection's watch. */
const settleTokenQuery = (entityId: string, state: { data?: string; error: unknown }) => {
  for (const watch of cacheWatches) watch({ type: 'updated', query: { queryHash: JSON.stringify(['attachment', entityId]), state } });
};
/** The mutation queue as the connection layer reads it: a create still waiting holds its rows. */
let queuedMutations: { state: { status: string; variables: unknown } }[] = [];

vi.mock('y-websocket', () => ({ WebsocketProvider: MockProvider }));
vi.mock('y-protocols/awareness', () => ({ Awareness: MockAwareness }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { warning: vi.fn() } }));
vi.mock('i18next', () => ({ default: { t: (k: string) => k }, t: (k: string) => k }));
vi.mock('shared', () => ({ appConfig: { slug: 'test', yjsUrl: 'http://localhost:1234', services: { yjs: { enabled: true } } } }));
vi.mock('@tanstack/react-query', () => ({
  hashKey: (key: unknown) => JSON.stringify(key),
  onlineManager: {
    isOnline: () => online,
    subscribe: (listener: (online: boolean) => void) => {
      onlineListener = listener;
      return () => {};
    },
  },
}));
vi.mock('~/query/query-client', () => ({
  queryClient: {
    invalidateQueries: vi.fn(),
    query: async (options: { params: { entityId: string } }) => {
      try {
        const token = await tokenQuery(options);
        tokens.set(options.params.entityId, token);
        settleTokenQuery(options.params.entityId, { data: token, error: null });
        return token;
      } catch (error) {
        settleTokenQuery(options.params.entityId, { error });
        throw error;
      }
    },
    getQueryCache: () => ({
      find: () => ({ getObserversCount: () => 1 }),
      subscribe: (watch: Parameters<typeof cacheWatches.add>[0]) => {
        cacheWatches.add(watch);
        return () => cacheWatches.delete(watch);
      },
    }),
    getQueryState: ([, entityId]: string[]) => ({ data: tokens.get(entityId), error: null }),
    getMutationCache: () => ({ getAll: () => queuedMutations }),
  },
}));
vi.mock('~/modules/common/yjs/query', () => ({
  yjsTokenKeys: { entity: (...key: unknown[]) => key },
  yjsTokenQueryOptions: (params: unknown) => ({ params }),
  yjsTokenRefusal: (error: { status?: number } | null) => (error?.status === 404 ? 'deleted' : error?.status === 403 ? 'denied' : null),
}));
vi.mock('~/env', () => ({ isDebugMode: false }));
/** Each description a connection wrote into the caches, by entity id. */
const patchedDescriptions: [string, string][] = [];
vi.mock('~/modules/common/description/description-updater', () => ({
  patchCollaborativeDescription: (_entityType: string, entity: { id: string }, description: string) =>
    patchedDescriptions.push([entity.id, description]),
}));
/** The notice for parked edits; its BlockNote clipboard helpers need more of `shared` than this suite mocks. */
const shownNotices = vi.fn();
vi.mock('~/modules/common/yjs/unsaveable-notices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/modules/common/yjs/unsaveable-notices')>()),
  showUnsaveableNotice: shownNotices,
}));
vi.mock('~/query/realtime/tab-coordinator', () => ({ isLeader: () => false, tabCoordinatorStore: { subscribe: () => () => {} } }));
vi.mock('~/modules/common/yjs/yjs-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/modules/common/yjs/yjs-store')>();
  return {
    ...actual,
    loadYDoc: async (key: Parameters<typeof actual.loadYDoc>[0]) => {
      const loaded = await actual.loadYDoc(key);
      if (loadGate) await loadGate;
      return loaded;
    },
  };
});

const { userStore } = await import('~/modules/user/user-store');
const { bindLocalUserDb, closeLocalUserDb } = await import('~/query/local-user-db');
const { createYDocWriter, flushYjsStore } = await import('~/modules/common/yjs/yjs-store');
const { findConnection, resumeConnection, useYjsConnection } = await import('~/modules/common/yjs/yjs-connections');
const { buildYjsSeed, descriptionOf } = await import('shared/documents/yjs-seed');
const { yjsFragmentName } = await import('shared/documents/yjs-protocol');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Db = ReturnType<typeof bindLocalUserDb>;
type Hook = ReturnType<typeof useYjsConnection>;

let counter = 0;
let owner = '';
let db: Db;
let root: Root | undefined;
const scope = { tenantId: 'tenant-1', organizationId: 'org-1' };

beforeEach(() => {
  owner = `user-${++counter}`;
  db = bindLocalUserDb(owner);
  online = true;
  loadGate = null;
  queuedMutations = [];
  tokenQuery.mockReset();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.useRealTimers();
  await flushYjsStore();
  closeLocalUserDb();
  await Dexie.delete(`test:${owner}`);
});

const keyOf = (entityId: string) => ({ entityType: 'attachment' as const, entityId });
const keyPath = (entityId: string) => ['attachment', entityId] as ['attachment', string];

/** Stores a document as an earlier page left it: `text`, of `generation`, with its edit unsynced when asked. */
async function seedStored(entityId: string, text: string, opts: { generation?: string; unsynced?: boolean } = {}) {
  const doc = new Y.Doc();
  const writer = createYDocWriter({ ...keyOf(entityId), ...scope }, doc, opts.generation ?? 'gen-1');
  await flushYjsStore();
  let update: Uint8Array = new Uint8Array();
  doc.once('update', (u: Uint8Array) => {
    update = u;
  });
  doc.getText('t').insert(0, text);
  writer?.append(update, opts.unsynced ?? false);
  await flushYjsStore();
  // Unsynced, its row stays local, as a page since closed left it: no writer of this page proves it.
  if (!opts.unsynced) await db.yDocUpdates.where('[entityType+entityId]').equals(keyPath(entityId)).modify({ local: 0 });
  doc.destroy();
  await flushYjsStore();
}

/** Mounts one editor's connection, as the host does once it holds a token. */
async function mountConnection(entityId = `doc-${++counter}`) {
  tokens.set(entityId, 'token-v1');
  let latest: Hook = null;
  const Harness = () => {
    latest = useYjsConnection({ entityType: 'attachment', entityId, ...scope, enabled: true });
    return null;
  };
  root = createRoot(document.createElement('div'));
  await act(async () => root?.render(createElement(Harness)));
  const provider = providers.at(-1)!;
  return { entityId, provider, state: () => latest, conn: () => findConnection(`attachment:${entityId}`)! };
}

/** The relay announces the document's generation, before every handshake answer. */
const announce = (provider: MockProvider, generation: string) =>
  act(async () => {
    const decoder = decoding.createDecoder(encoding.encode((encoder) => encoding.writeVarString(encoder, generation)));
    provider.messageHandlers[4]?.(undefined, decoder, provider, true, 4);
  });
/** The handshake: a socket opens, Step1 goes out, the relay's Step2 arrives (synced), and this client's Step2 goes out. */
const handshake = (provider: MockProvider, generation = 'gen-1') =>
  act(async () => {
    provider.openSocket();
    provider.sendSync(0);
    const decoder = decoding.createDecoder(encoding.encode((encoder) => encoding.writeVarString(encoder, generation)));
    provider.messageHandlers[4]?.(undefined, decoder, provider, true, 4);
    provider.synced = true;
    provider.emit('sync', true);
    provider.sendSync(1);
  });
const relaySaved = (provider: MockProvider) => act(async () => provider.messageHandlers[5]?.(undefined, undefined, provider, true, 5));
/** A local edit, as the editor makes it; y-websocket sends it at once while connected. */
const editLocally = (provider: MockProvider, text: string) =>
  act(async () => {
    if (provider.wsconnected) provider.sendSync(2);
    provider.doc.getText('t').insert(provider.doc.getText('t').length, text);
  });
const unloadAsks = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
const rows = (entityId: string) => db.yDocUpdates.where('[entityType+entityId]').equals(keyPath(entityId)).toArray();
const settled = async () => {
  await act(async () => {
    await flushYjsStore();
  });
};

describe('yjs connection with the store: loading before connect', () => {
  it("must not merge a late load of another generation: its unsynced edits are parked, and the document keeps the relay's", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await seedStored('slow-2', 'old history', { unsynced: true });
    let open = () => {};
    loadGate = new Promise((resolve) => {
      open = resolve;
    });
    const { provider, conn } = await mountConnection('slow-2');
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    await announce(provider, 'gen-2');

    await act(async () => open());
    await vi.waitFor(async () => expect(await db.unsaveableYDocs.count()).toBe(1));

    const [parked] = await db.unsaveableYDocs.toArray();
    expect(parked).toMatchObject({ reason: 'replaced', generation: 'gen-1' });
    expect(await db.yDocs.get(keyPath('slow-2'))).toBeUndefined();
    expect(provider.doc.getText('t').toString()).toBe('');
    expect(conn().generation).toBe('gen-2');
  });

  it('must not connect once a slow load answers when a token refusal stopped the connection meanwhile', async () => {
    await seedStored('refused-early', 'stored text');
    let open = () => {};
    loadGate = new Promise((resolve) => {
      open = resolve;
    });
    const { entityId, provider, state, conn } = await mountConnection('refused-early');
    await act(async () => settleTokenQuery(entityId, { error: { status: 403 } }));
    expect(state()?.stopped).toBe(true);

    await act(async () => open());
    await vi.waitFor(() => expect(conn().loaded).toBe(true));
    expect(provider.connect).not.toHaveBeenCalled();
  });
});

describe('yjs connection with the store: opened for editing', () => {
  it('stores a document once opened for editing, by a focus or a local edit after its first sync, and never a warm editor', async () => {
    // A focus before the first sync waits for it: storing then would keep an empty document.
    const focused = await mountConnection();
    await act(async () => focused.state()?.markStored());
    await settled();
    expect(await db.yDocs.get(keyPath(focused.entityId))).toBeUndefined();
    await handshake(focused.provider);
    await settled();
    expect(await db.yDocs.get(keyPath(focused.entityId))).toMatchObject({ generation: 'gen-1', unsynced: 0 });
    await act(async () => root?.unmount());

    // A warm editor, synced but never focused or edited, stores nothing; its first local edit stores it, as a local row.
    const warm = await mountConnection();
    await handshake(warm.provider);
    await settled();
    expect(await db.yDocs.get(keyPath(warm.entityId))).toBeUndefined();
    await editLocally(warm.provider, 'typed');
    await settled();
    expect(await db.yDocs.get(keyPath(warm.entityId))).toMatchObject({ unsynced: 1 });
    expect((await rows(warm.entityId)).map((row) => row.local)).toEqual([1]);
  });
});

describe('yjs connection with the store: proofs', () => {
  it("a connection turned clean proves this tab's rows", async () => {
    const { entityId, provider, state } = await mountConnection();
    await handshake(provider);
    await relaySaved(provider);
    await editLocally(provider, 'typed');
    await settled();
    expect((await db.yDocs.get(keyPath(entityId)))?.unsynced).toBe(1);

    await relaySaved(provider);
    await settled();
    expect(state()?.unsynced).toBe(false);
    expect((await db.yDocs.get(keyPath(entityId)))?.unsynced).toBe(0);
  });
});

describe('yjs connection with the store: the unload guard', () => {
  it('asks before unload while an unsynced edit lives only in memory: until it is committed, once storing failed, or with no database', async () => {
    const { provider, state } = await mountConnection();
    await handshake(provider);
    await relaySaved(provider);
    await act(async () => onlineListener?.(false));
    provider.wsconnected = false;

    // Stored edits survive the tab: it asks only until the edit is committed.
    await editLocally(provider, 'offline');
    expect(unloadAsks()).toBe(true);
    await settled();
    expect(unloadAsks()).toBe(false);

    // Storing failed for good: the edit lives in this tab only.
    const spy = vi.spyOn(db.yDocUpdates, 'add').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await editLocally(provider, ' no room');
    await settled();
    spy.mockRestore();
    expect(state()?.storageFailed).toBe(true);
    expect(unloadAsks()).toBe(true);

    // Once the relay saved the edits it stops asking.
    await handshake(provider);
    await relaySaved(provider);
    expect(unloadAsks()).toBe(false);

    // No database bound: every unsynced edit lives in memory only.
    await act(async () => root?.unmount());
    closeLocalUserDb();
    const bare = await mountConnection();
    await handshake(bare.provider);
    await relaySaved(bare.provider);
    bare.provider.wsconnected = false;
    await editLocally(bare.provider, 'in memory');
    expect(unloadAsks()).toBe(true);
  });
});

describe('yjs connection with the store: an upload that outlives its editor', () => {
  it('must not let a document go while an upload into it runs: a hold keeps it past its grace period and names its blocks in the presence', async () => {
    const { entityId, provider, state, conn } = await mountConnection();
    await handshake(provider);
    const held = conn();
    const presence = held.awareness as unknown as MockAwareness;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const hold = state()?.holdDocument(['block-1', 'block-2']);
    const claim = { by: null, blocks: ['block-1', 'block-2'] };
    expect(presence.setLocalStateField).toHaveBeenLastCalledWith('uploads', claim);
    // A peer that joined or reconnected meanwhile ignores a state it already holds at that clock: the claim is renewed
    presence.setLocalStateField.mockClear();
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(presence.setLocalStateField).toHaveBeenCalledWith('uploads', claim);

    await act(async () => root?.unmount());
    root = undefined;
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect([findConnection(`attachment:${entityId}`), provider.destroy.mock.calls.length]).toEqual([held, 0]);
    await expect(hold?.fragment()).resolves.toBe(held.fragment);

    hold?.release();
    expect(presence.setLocalStateField).toHaveBeenLastCalledWith('uploads', null);
    presence.setLocalStateField.mockClear();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect([findConnection(`attachment:${entityId}`), provider.destroy.mock.calls.length, presence.setLocalStateField.mock.calls]).toEqual([
      undefined,
      1,
      [],
    ]);
  });

  // The relay passes presence on at once and a write only once stored: a claim cleared as the file is written arrives first
  it("must not clear an upload's claim before the relay saved its write; presence counts only while the relay's socket is synced", async () => {
    const { provider, state, conn } = await mountConnection();
    expect(state()?.presence).toBe(false);
    await handshake(provider);
    await relaySaved(provider);
    expect(state()?.presence).toBe(true);
    const presence = conn().awareness as unknown as MockAwareness;
    const hold = state()?.holdDocument(['block-1']);

    await editLocally(provider, 'the file written in');
    hold?.release();
    expect(presence.setLocalStateField).toHaveBeenLastCalledWith('uploads', { by: null, blocks: ['block-1'] });
    await relaySaved(provider);
    expect(presence.setLocalStateField).toHaveBeenLastCalledWith('uploads', null);

    await act(async () => provider.emit('sync', false));
    expect(state()?.presence).toBe(false);
  });

  // The relay drops a presence entry past 4,096 bytes whole, the cursor with it: 100 ids took 4,088
  it('must not announce more blocks than presence carries: past 40 it lists 40 and says there are more', async () => {
    const { provider, state, conn } = await mountConnection();
    await handshake(provider);
    const ids = Array.from({ length: 45 }, () => crypto.randomUUID());
    const hold = state()?.holdDocument(ids);
    expect((conn().awareness as unknown as MockAwareness).setLocalStateField).toHaveBeenLastCalledWith('uploads', {
      by: null,
      blocks: ids.slice(0, 40),
      more: true,
    });
    hold?.release();
  });

  it("must not write an upload's end into a document a rebuild replaced: the hold waits for the fresh one to sync, and gives none once it stopped", async () => {
    const { provider, state, conn } = await mountConnection();
    await handshake(provider);
    const hold = state()?.holdDocument(['block-1']);
    await announce(provider, 'gen-2');
    const rebuilt = providers.at(-1)!;
    expect(rebuilt).not.toBe(provider);
    // The fresh document's presence names the block too
    expect((conn().awareness as unknown as MockAwareness).setLocalStateField).toHaveBeenLastCalledWith('uploads', { by: null, blocks: ['block-1'] });

    let written: unknown = 'waiting';
    void hold?.fragment().then((fragment) => {
      written = fragment;
    });
    await settled();
    expect(written).toBe('waiting');
    await handshake(rebuilt, 'gen-2');
    await vi.waitFor(() => expect(written).toBe(rebuilt.doc.getXmlFragment(yjsFragmentName)));

    // Edit rights withdrawn: nothing written now could reach a server
    await act(async () => rebuilt.emit('connection-close', { code: 4003 }));
    await expect(hold?.fragment()).resolves.toBeNull();
    hold?.release();
  });
});

describe('yjs connection with the store: sign-out', () => {
  afterEach(() => {
    userStore.setState({ user: null });
  });

  it('leaves the stored edits untouched and lets the connection go: the same user’s next session resumes them', async () => {
    userStore.setState({ user: { id: owner } as never });
    const { entityId, provider } = await mountConnection();
    await handshake(provider);
    await relaySaved(provider);
    provider.wsconnected = false;
    await editLocally(provider, 'unsaved');
    await settled();

    // Signed out: the connection goes with the user, and the editor with the page.
    await act(async () => userStore.setState({ user: null }));
    await act(async () => root?.unmount());
    root = undefined;
    await settled();

    expect(provider.destroy).toHaveBeenCalledOnce();
    expect(unloadAsks()).toBe(false);
    expect(await db.yDocs.get(keyPath(entityId))).toMatchObject({ unsynced: 1 });
    expect((await rows(entityId)).filter((row) => row.local === 1)).toHaveLength(1);
  });
});

describe('yjs connection with the store: other tabs', () => {
  /** Another tab of this user, on the app's channel. */
  function otherTab() {
    const received: { kind: string; key: string; generation: string; update?: Uint8Array; vector?: Uint8Array; rowId?: number | null }[] = [];
    const channel = new BroadcastChannel(`test:${owner}:ydoc-tabs:1`);
    channel.onmessage = (event) => received.push(event.data);
    return { channel, received };
  }
  /** An edit made in another tab's copy of the document. */
  const peerEdit = (base: Y.Doc, text: string) => {
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(base));
    const before = Y.encodeStateVector(peer);
    peer.getText('t').insert(peer.getText('t').length, text);
    return Y.encodeStateAsUpdate(peer, before);
  };

  it('applies an update to a connection of the same document and generation, and ignores another generation’s', async () => {
    await seedStored('tabs-1', 'base ');
    const tab = otherTab();
    const { provider } = await mountConnection('tabs-1');
    await vi.waitFor(() => expect(provider.doc.getText('t').toString()).toBe('base '));

    tab.channel.postMessage({ kind: 'update', key: 'attachment:tabs-1', generation: 'gen-2', update: peerEdit(provider.doc, 'stale'), rowId: 1 });
    tab.channel.postMessage({ kind: 'update', key: 'attachment:tabs-1', generation: 'gen-1', update: peerEdit(provider.doc, 'peer'), rowId: 2 });

    await vi.waitFor(() => expect(provider.doc.getText('t').toString()).toBe('base peer'));
    tab.channel.close();
  });

  it('must not store again or send an update another tab stored; one whose write failed is stored, not local', async () => {
    await seedStored('tabs-2', 'base ');
    const tab = otherTab();
    const { provider, state, conn } = await mountConnection('tabs-2');
    await vi.waitFor(() => expect(provider.doc.getText('t').toString()).toBe('base '));
    const origins: unknown[] = [];
    provider.doc.on('update', (_update: Uint8Array, origin: unknown) => origins.push(origin));
    const before = (await rows('tabs-2')).length;

    tab.channel.postMessage({ kind: 'update', key: 'attachment:tabs-2', generation: 'gen-1', update: peerEdit(provider.doc, 'stored'), rowId: 99 });
    await vi.waitFor(() => expect(provider.doc.getText('t').toString()).toBe('base stored'));
    await settled();
    expect(await rows('tabs-2')).toHaveLength(before);
    expect(conn().applied.ids.has(99)).toBe(true);

    tab.channel.postMessage({ kind: 'update', key: 'attachment:tabs-2', generation: 'gen-1', update: peerEdit(provider.doc, '!'), rowId: null });
    await vi.waitFor(() => expect(provider.doc.getText('t').toString()).toBe('base stored!'));
    await settled();
    expect((await rows('tabs-2')).slice(before).map((row) => row.local)).toEqual([0]);

    // Applied with the provider as origin: y-websocket does not send it, and it is no edit of this tab.
    expect(origins).toEqual([provider, provider]);
    expect(state()?.unsynced).toBe(false);
    tab.channel.close();
  });
});

describe('yjs connection with the store: boot resume', () => {
  it('opens a background connection that fetches its token, uploads through the handshake, and goes once clean', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    await seedStored('resume-1', 'typed offline', { unsynced: true });
    const record = (await db.yDocs.get(keyPath('resume-1')))!;
    tokenQuery.mockResolvedValueOnce('token-resume');

    const done = resumeConnection(record);
    await vi.waitFor(() => expect(providers.at(-1)?.connect).toHaveBeenCalled());
    const provider = providers.at(-1)!;
    expect(provider.params.token).toBe('token-resume');
    expect(provider.textAtConnect).toEqual(['typed offline']);

    await handshake(provider);
    await relaySaved(provider);
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    await done;
    await settled();
    expect(await db.yDocs.get(keyPath('resume-1'))).toMatchObject({ unsynced: 0 });

    // No editor holds it: it goes after the grace period.
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(provider.destroy).toHaveBeenCalledOnce();
  });

  it('parks the stored edits only when the token route refuses, the entity gone or edit rights lost, never on a network failure', async () => {
    // A network failure: the next reconnect resumes them.
    await seedStored('resume-offline', 'waiting', { unsynced: true });
    tokenQuery.mockRejectedValueOnce(new NetworkError('Failed to fetch'));
    await resumeConnection((await db.yDocs.get(keyPath('resume-offline')))!);
    await settled();
    expect(await db.yDocs.get(keyPath('resume-offline'))).toMatchObject({ unsynced: 1 });
    expect(await db.unsaveableYDocs.count()).toBe(0);

    // A refusal: they can never be saved, so they are parked with a notice to copy them.
    await seedStored('resume-refused', 'never to be saved', { unsynced: true });
    const opened = providers.length;
    tokenQuery.mockRejectedValueOnce({ status: 403 });
    await resumeConnection((await db.yDocs.get(keyPath('resume-refused')))!);
    await settled();

    expect(providers).toHaveLength(opened);
    expect(await db.yDocs.get(keyPath('resume-refused'))).toBeUndefined();
    const [parked] = await db.unsaveableYDocs.toArray();
    expect(parked).toMatchObject({ entityId: 'resume-refused', reason: 'denied', generation: 'gen-1' });
    const check = new Y.Doc();
    Y.applyUpdate(check, parked.state);
    expect(check.getText('t').toString()).toBe('never to be saved');
  });
});

describe('yjs connection with the store: offline seed', () => {
  const paragraph = (text: string) =>
    JSON.stringify([{ id: 'p1', type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children: [] }]);
  const seedOf = (entityId: string, description: string | null) => buildYjsSeed({ entityType: 'attachment', entityId }, description);
  const fragmentText = (doc: Y.Doc) => doc.getXmlFragment(yjsFragmentName).toString();

  /** Mounts an editor's connection as the host does offline: no token, and the cached description to seed from. */
  async function mountOffline(entityId: string, description: string | null, opts: { token?: string } = {}) {
    if (opts.token) tokens.set(entityId, opts.token);
    let latest: Hook = null;
    const Harness = () => {
      latest = useYjsConnection({ entityType: 'attachment', entityId, ...scope, enabled: true, offlineSeed: { description } });
      return null;
    };
    root = createRoot(document.createElement('div'));
    await act(async () => root?.render(createElement(Harness)));
    const provider = providers.at(-1)!;
    return { entityId, provider, state: () => latest, conn: () => findConnection(`attachment:${entityId}`)! };
  }
  const goOnline = (value: boolean) =>
    act(async () => {
      online = value;
      onlineListener?.(value);
    });

  it('opens a document never stored here from the cached description, as the server seeds it, and stores it only once edited', async () => {
    online = false;
    const description = paragraph('Written before going offline');
    const { entityId, provider, state, conn } = await mountOffline('seed-1', description);
    await vi.waitFor(() => expect(state()?.ready).toBe(true));

    const seed = seedOf(entityId, description);
    expect(conn().generation).toBe(seed.generation);
    expect(Buffer.from(Y.encodeStateVector(provider.doc)).equals(Buffer.from(Y.encodeStateVectorFromUpdate(seed.state)))).toBe(true);
    expect(fragmentText(provider.doc)).toContain('Written before going offline');
    expect(provider.connect).not.toHaveBeenCalled();
    // The seed is no edit: nothing to save, nothing stored for a warm editor.
    expect(state()?.unsynced).toBe(false);
    await settled();
    expect(await db.yDocs.get(keyPath(entityId))).toBeUndefined();

    await editLocally(provider, 'typed offline');
    await settled();
    expect(state()?.unsynced).toBe(true);
    expect(await db.yDocs.get(keyPath(entityId))).toMatchObject({ generation: seed.generation, unsynced: 1 });
    expect((await rows(entityId)).map((row) => row.local)).toEqual([1]);
  });

  it('must not seed over a stored copy: the stored document and its generation open, offline too', async () => {
    await seedStored('seed-2', 'stored text', { generation: 'gen-stored' });
    online = false;
    const { provider, state, conn } = await mountOffline('seed-2', paragraph('cached'));
    await vi.waitFor(() => expect(state()?.ready).toBe(true));
    expect(conn().generation).toBe('gen-stored');
    expect(provider.doc.getText('t').toString()).toBe('stored text');
    expect(fragmentText(provider.doc)).toBe('');
  });

  it('must not seed while the entity’s create waits in the queue: its token would answer 404, read as a deletion', async () => {
    online = false;
    queuedMutations = [{ state: { status: 'pending', variables: { data: [{ id: 'seed-3' }] } } }];
    const { state, conn } = await mountOffline('seed-3', paragraph('created offline'));
    await vi.waitFor(() => expect(conn().loaded).toBe(true));
    await settled();
    expect(state()?.ready).toBe(false);
    expect(conn().generation).toBeNull();

    // A create already sent does not hold it back.
    queuedMutations = [{ state: { status: 'success', variables: { data: [{ id: 'seed-4' }] } } }];
    const sent = await mountOffline('seed-4', paragraph('created online'));
    await vi.waitFor(() => expect(sent.state()?.ready).toBe(true));
  });

  it('must not seed online, nor a description the server could not seed either', async () => {
    const atHand = await mountOffline('seed-5', paragraph('online'), { token: 'token-v1' });
    await vi.waitFor(() => expect(atHand.conn().loaded).toBe(true));
    await settled();
    expect(atHand.state()?.ready).toBe(false);
    expect(atHand.conn().generation).toBeNull();
    await act(async () => root?.unmount());

    online = false;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unconvertible = JSON.stringify([{ id: 'x', type: 'no-such-block', props: {}, content: [], children: [] }]);
    const refused = await mountOffline('seed-6', unconvertible);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    expect(refused.state()?.ready).toBe(false);
    expect(refused.conn().offlineSeed).toBeUndefined();
    warn.mockRestore();
  });

  it('seeds a connection opened online once the network goes before its first sync', async () => {
    const description = paragraph('opened online');
    const { entityId, state, conn } = await mountOffline('seed-7', description, { token: 'token-v1' });
    await vi.waitFor(() => expect(conn().loaded).toBe(true));
    await settled();
    expect(state()?.ready).toBe(false);
    await goOnline(false);
    await vi.waitFor(() => expect(state()?.ready).toBe(true));
    expect(conn().generation).toBe(seedOf(entityId, description).generation);
  });

  it('merges with the server’s seed of the same description: no rebuild, and the offline edits are saved by the handshake', async () => {
    online = false;
    const description = paragraph('shared start');
    const { entityId, provider, state } = await mountOffline('seed-8', description);
    await vi.waitFor(() => expect(state()?.ready).toBe(true));
    await editLocally(provider, 'offline edit');
    await settled();
    expect(state()?.unsynced).toBe(true);

    await goOnline(true);
    await handshake(provider, seedOf(entityId, description).generation);
    await relaySaved(provider);
    expect(state()?.rebuilds).toBe(0);
    expect(state()?.unsynced).toBe(false);
    expect(provider.doc.getText('t').toString()).toBe('offline edit');
    expect(await db.unsaveableYDocs.count()).toBe(0);
    await settled();
    expect((await rows(entityId)).filter((row) => row.local === 1)).toEqual([]);
  });

  it('parks the offline edits when the server holds another generation, and never seeds that document offline again', async () => {
    online = false;
    const { entityId, provider, state, conn } = await mountOffline('seed-9', paragraph('stale cache'));
    await vi.waitFor(() => expect(state()?.ready).toBe(true));
    await editLocally(provider, 'offline edit');
    await settled();

    await goOnline(true);
    await announce(provider, 'gen-server');
    await vi.waitFor(async () => expect(await db.unsaveableYDocs.count()).toBe(1));
    expect((await db.unsaveableYDocs.toArray())[0]).toMatchObject({ entityId, reason: 'replaced' });
    expect(state()?.rebuilds).toBe(1);
    expect(conn().offlineSeed).toBeUndefined();

    await goOnline(false);
    expect(state()?.ready).toBe(false);
    expect(conn().generation).toBeNull();
  });

  describe('rebase onto a server document of another generation', () => {
    const blockText = (doc: Y.Doc, index: number) => {
      const group = doc.getXmlFragment(yjsFragmentName).get(0) as Y.XmlElement;
      return ((group.get(index) as Y.XmlElement).get(0) as Y.XmlElement).get(0) as Y.XmlText;
    };
    const twoBlocks = (first: string, second: string) =>
      JSON.stringify(
        [first, second].map((text, i) => ({
          id: `b${i}`,
          type: 'paragraph',
          props: {},
          content: [{ type: 'text', text, styles: {} }],
          children: [],
        })),
      );
    const textsOf = (doc: Y.Doc) =>
      (JSON.parse(descriptionOf(doc)) as { content: { text: string }[] }[]).map((b) => b.content.map(({ text }) => text).join(''));

    /** An attachment edited online since the server seeded it: its document's generation is the original text's, its row holds the edit. */
    const editedOnServer = (entityId: string, change?: (doc: Y.Doc) => void) => {
      const server = new Y.Doc();
      Y.applyUpdate(server, seedOf(entityId, twoBlocks('Original', 'Second')).state);
      const edited = blockText(server, 0);
      edited.delete(0, edited.length);
      edited.insert(0, 'Edited');
      const cached = descriptionOf(server);
      change?.(server);
      return { server, cached };
    };

    /** Offline: seed from the cached row and edit the second block; online: the relay announces its generation, then syncs the fresh document. */
    async function editOfflineThenSync(entityId: string, cached: string, server: Y.Doc) {
      online = false;
      const { provider, state, conn } = await mountOffline(entityId, cached);
      await vi.waitFor(() => expect(state()?.ready).toBe(true));
      await act(async () => blockText(provider.doc, 1).insert(6, ' offline'));
      await settled();
      expect(await db.yDocs.get(keyPath(entityId))).toMatchObject({ seed: { description: cached }, unsynced: 1 });

      await goOnline(true);
      await announce(provider, 'gen-server');
      const fresh = providers.at(-1)!;
      expect(fresh).not.toBe(provider);
      await act(async () => Y.applyUpdate(fresh.doc, Y.encodeStateAsUpdate(server), fresh));
      await handshake(fresh, 'gen-server');
      await settled();
      return { fresh, state, conn };
    }

    it('saves offline edits to an attachment edited online since its document was seeded, with no notice: a reload kept parking them', async () => {
      const entityId = 'rebase-1';
      const { server, cached } = editedOnServer(entityId);
      shownNotices.mockClear();

      const { fresh, state } = await editOfflineThenSync(entityId, cached, server);

      expect(textsOf(fresh.doc)).toEqual(['Edited', 'Second offline']);
      expect(state()?.unsynced).toBe(true);
      await vi.waitFor(async () => expect(await db.unsaveableYDocs.count()).toBe(0));
      expect(shownNotices).not.toHaveBeenCalled();
      expect(patchedDescriptions.findLast(([id]) => id === entityId)?.[1]).toBe(descriptionOf(fresh.doc));
    });

    it('must not write over a block someone changed while this device was offline: those edits park with their notice', async () => {
      const entityId = 'rebase-2';
      const { server, cached } = editedOnServer(entityId, (doc) => blockText(doc, 1).insert(0, 'Colleague: '));
      shownNotices.mockClear();

      const { fresh } = await editOfflineThenSync(entityId, cached, server);

      expect(textsOf(fresh.doc)).toEqual(['Edited', 'Colleague: Second']);
      await vi.waitFor(() => expect(shownNotices).toHaveBeenCalledWith(expect.objectContaining({ entityId, reason: 'replaced' })));
      expect(await db.unsaveableYDocs.count()).toBe(1);
    });
  });

  it('must not seed ahead of a slow stored copy: the seed waits for the load, which then opens the stored edits', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await seedStored('seed-10', 'stored edit', { unsynced: true });
    let open = () => {};
    loadGate = new Promise((resolve) => {
      open = resolve;
    });
    online = false;
    const { provider, state, conn } = await mountOffline('seed-10', paragraph('cached'));
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(state()?.ready).toBe(false);

    await act(async () => open());
    await vi.waitFor(() => expect(state()?.ready).toBe(true));
    expect(conn().generation).toBe('gen-1');
    expect(provider.doc.getText('t').toString()).toBe('stored edit');
    expect(await db.unsaveableYDocs.count()).toBe(0);
  });

  it('greets other tabs under the seed’s generation, so two tabs that seeded the same description exchange their edits', async () => {
    const channel = new BroadcastChannel(`test:${owner}:ydoc-tabs:1`);
    const received: { kind: string; generation: string }[] = [];
    channel.onmessage = (event) => received.push(event.data);
    online = false;
    const description = paragraph('two tabs');
    const { entityId, provider, state } = await mountOffline('seed-11', description);
    await vi.waitFor(() => expect(state()?.ready).toBe(true));
    const { generation } = seedOf(entityId, description);
    await vi.waitFor(() => expect(received).toContainEqual(expect.objectContaining({ kind: 'hello', generation })));

    // The other tab seeded the same bytes: its edit applies on top of this tab's seed.
    const peer = new Y.Doc();
    Y.applyUpdate(peer, seedOf(entityId, description).state);
    const before = Y.encodeStateVector(peer);
    peer.getText('t').insert(0, 'from the other tab');
    channel.postMessage({ kind: 'update', key: `attachment:${entityId}`, generation, update: Y.encodeStateAsUpdate(peer, before), rowId: null });
    await vi.waitFor(() => expect(provider.doc.getText('t').toString()).toBe('from the other tab'));
    expect(provider.doc.getXmlFragment(yjsFragmentName).length).toBe(1);
    channel.close();
  });

  it('fetches its own token once online when its editor is gone, and connects with it', async () => {
    online = false;
    const { entityId, provider, state } = await mountOffline('seed-12', paragraph('closed editor'));
    await vi.waitFor(() => expect(state()?.ready).toBe(true));
    await editLocally(provider, 'offline edit');
    await settled();
    // The editor closed: no token query observes the document, and its unsaved edits keep the connection.
    await act(async () => root?.unmount());
    root = undefined;
    tokenQuery.mockResolvedValue('token-v1');

    await goOnline(true);
    await vi.waitFor(() => expect(provider.connect).toHaveBeenCalledOnce());
    expect(tokenQuery).toHaveBeenCalledWith({ params: expect.objectContaining({ entityId }) });
    expect(provider.params.token).toBe('token-v1');
  });

  it('ends a connection that never held a token once the token route refuses it: its offline edits are parked', async () => {
    online = false;
    const { entityId, provider, state } = await mountOffline('seed-13', paragraph('deleted meanwhile'));
    await vi.waitFor(() => expect(state()?.ready).toBe(true));
    await editLocally(provider, 'offline edit');
    await settled();
    tokenQuery.mockRejectedValue({ status: 404 });

    await goOnline(true);
    await vi.waitFor(async () => expect(await db.unsaveableYDocs.count()).toBe(1));
    expect((await db.unsaveableYDocs.toArray())[0]).toMatchObject({ entityId, reason: 'deleted' });
    expect(state()?.stopped).toBe(true);
    expect(state()?.deleted).toBe(true);
    expect(provider.connect).not.toHaveBeenCalled();
  });

  it('must not ask for a token while the entity’s create waits: it is not seeded, so it waits for its editor', async () => {
    online = false;
    queuedMutations = [{ state: { status: 'pending', variables: { data: [{ id: 'seed-14' }] } } }];
    const { conn } = await mountOffline('seed-14', paragraph('created offline'));
    await vi.waitFor(() => expect(conn().loaded).toBe(true));
    await goOnline(true);
    await settled();
    expect(tokenQuery).not.toHaveBeenCalled();
  });

  it('puts the server’s description back in the caches once it parked the edits they showed, its editor gone too', async () => {
    online = false;
    patchedDescriptions.length = 0;
    const { entityId, provider, state } = await mountOffline('seed-15', paragraph('stale cache'));
    await vi.waitFor(() => expect(state()?.ready).toBe(true));
    await editLocally(provider, 'offline edit');
    await settled();
    await act(async () => root?.unmount());
    root = undefined;

    await goOnline(true);
    await announce(provider, 'gen-server');
    await vi.waitFor(async () => expect(await db.unsaveableYDocs.count()).toBe(1));
    const rebuilt = providers.at(-1)!;
    expect(rebuilt).not.toBe(provider);
    expect(patchedDescriptions).toEqual([]);

    // The server's document arrives with the rebuilt connection's handshake.
    Y.applyUpdate(rebuilt.doc, seedOf(entityId, paragraph('server text')).state, rebuilt);
    await handshake(rebuilt, 'gen-server');
    expect(patchedDescriptions).toHaveLength(1);
    expect(patchedDescriptions[0][0]).toBe(entityId);
    expect(patchedDescriptions[0][1]).toContain('server text');
  });

  it('must not touch the caches when a rebuild parked nothing: they never showed an edit', async () => {
    online = false;
    patchedDescriptions.length = 0;
    const { provider, state } = await mountOffline('seed-16', paragraph('clean'));
    await vi.waitFor(() => expect(state()?.ready).toBe(true));
    await goOnline(true);
    await announce(provider, 'gen-server');
    await handshake(providers.at(-1)!, 'gen-server');
    expect(await db.unsaveableYDocs.count()).toBe(0);
    expect(patchedDescriptions).toEqual([]);
  });
});

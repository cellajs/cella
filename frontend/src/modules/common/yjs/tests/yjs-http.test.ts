// review:unreviewed

// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { ParkedYDocRecord, ParkReason } from '~/query/local-user-db';

/** The browser socket the provider's WebSocket polyfill extends. */
class FakeSocket {
  static readonly OPEN = 1;
  readonly OPEN = 1;
  readyState = 1;
  send(_data: Uint8Array) {}
  close() {}
}
vi.stubGlobal('WebSocket', FakeSocket);

class MockAwareness {
  destroy = vi.fn();
}

/** y-websocket's provider on a real document: no socket opens, and a test drives its attempts, syncs and frames. */
class MockProvider {
  params: Record<string, string>;
  synced = false;
  wsconnected = false;
  ws: FakeSocket | null = null;
  doc: Y.Doc;
  private readonly socketClass: new (
    url: string,
  ) => FakeSocket;
  messageHandlers: ((encoder: unknown, decoder: unknown, provider: unknown, emitSynced: boolean, type: number) => void)[] = [() => {}];
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  constructor(_url: string, _room: string, doc: Y.Doc, opts: { params: Record<string, string>; WebSocketPolyfill: new (url: string) => FakeSocket }) {
    this.params = { ...opts.params };
    this.doc = doc;
    this.socketClass = opts.WebSocketPolyfill;
    providers.push(this);
  }

  openSocket() {
    this.ws = new this.socketClass('ws://relay');
    this.emit('status', { status: 'connecting' });
    this.wsconnected = true;
    this.emit('status', { status: 'connected' });
  }
  /** The socket closes; y-websocket resets `synced` with it. */
  dropSocket() {
    this.ws = null;
    this.wsconnected = false;
    this.synced = false;
    this.emit('sync', false);
    this.emit('status', { status: 'disconnected' });
  }
  /** A sync frame y-websocket sends: a Step1 (0), Step2 (1) or Update (2). */
  sendSync(subtype: number) {
    this.ws?.send(new Uint8Array([0, subtype, 0]));
  }
  /** The relay's answer to the handshake, after which y-websocket reports the document synced. */
  receiveStep2() {
    this.synced = true;
    this.emit('sync', true);
  }

  on(event: string, cb: (...args: unknown[]) => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)?.add(cb);
  }
  off(event: string, cb: (...args: unknown[]) => void) {
    this.listeners.get(event)?.delete(cb);
  }
  emit(event: string, ...args: unknown[]) {
    for (const cb of this.listeners.get(event) ?? []) cb(...args);
  }

  connect = vi.fn();
  disconnect = vi.fn();
  destroy = vi.fn();
}
const providers: MockProvider[] = [];

let onlineListener: ((online: boolean) => void) | undefined;
let online = true;
const warning = vi.fn();

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const fromBase64url = (text: string) => new Uint8Array(Buffer.from(text, 'base64url'));

/** The server's document and generation behind the mocked routes, and the update each push carried. */
const server = { doc: new Y.Doc(), generation: 'gen-1', pushes: [] as Uint8Array[] };
const pullYjsDocument = vi.fn(async ({ body }: { body: { stateVector: string } }) => ({
  generation: server.generation,
  update: base64url(Y.encodeStateAsUpdate(server.doc, fromBase64url(body.stateVector))),
  stateVector: base64url(Y.encodeStateVector(server.doc)),
}));
const appendToServer = async ({ body }: { body: { update: string; generation: string } }) => {
  const update = fromBase64url(body.update);
  server.pushes.push(update);
  Y.applyUpdate(server.doc, update);
  return { status: 'appended' as const };
};
const pushYjsUpdate = vi.fn(appendToServer);
vi.mock('sdk', () => ({
  getYjsToken: vi.fn(),
  pullYjsDocument: (options: { body: { stateVector: string } }) => pullYjsDocument(options),
  pushYjsUpdate: (options: { body: { update: string; generation: string } }) => pushYjsUpdate(options),
}));

vi.mock('y-websocket', () => ({ WebsocketProvider: MockProvider }));
vi.mock('y-protocols/awareness', () => ({ Awareness: MockAwareness }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { warning: (...args: unknown[]) => warning(...args) } }));
vi.mock('i18next', () => ({ default: { t: (k: string) => k }, t: (k: string) => k }));
vi.mock('shared', () => ({ appConfig: { yjsUrl: 'http://localhost:1234' } }));
vi.mock('@tanstack/react-query', () => ({
  hashKey: (key: unknown) => JSON.stringify(key),
  queryOptions: (options: unknown) => options,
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
    // The connection's token renewal, answered from the cache.
    query: vi.fn(async () => 'token-v1'),
    getQueryCache: () => ({ find: () => ({ getObserversCount: () => 1 }), subscribe: () => () => {} }),
    // Every connection holds its token.
    getQueryState: () => ({ data: 'token-v1', error: null }),
    isMutating: () => 0,
  },
}));
vi.mock('~/env', () => ({ isDebugMode: false }));

const { httpChunkBytes } = await import('~/modules/common/yjs/http-transport');
const { ApiError } = await import('~/lib/api');
const { useYjsConnection } = await import('~/modules/common/yjs/use-yjs-connection');
const { findConnection } = await import('~/modules/common/yjs/connection-state');

const writer = {
  append: vi.fn(),
  prove: vi.fn(async () => {}),
  park: vi.fn(
    async (reason: ParkReason): Promise<ParkedYDocRecord> => ({
      entityType: 'attachment',
      entityId: 'doc',
      tenantId: 'tenant-1',
      organizationId: 'org-1',
      reason,
      state: new Uint8Array([0, 0]),
      at: 0,
    }),
  ),
  drop: vi.fn(async () => {}),
  failed: false,
  pending: false,
};

let root: Root | undefined;
let counter = 0;
let visibility: DocumentVisibilityState = 'visible';
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });

async function mountConnection() {
  const entityId = `doc-${++counter}`;
  let latest: ReturnType<typeof useYjsConnection> = null;
  const Harness = () => {
    latest = useYjsConnection({ entityType: 'attachment', entityId, tenantId: 'tenant-1', organizationId: 'org-1', enabled: true });
    return null;
  };
  root = createRoot(document.createElement('div'));
  await act(async () => root?.render(createElement(Harness)));
  const provider = providers.at(-1);
  const conn = findConnection(`attachment:${entityId}`);
  if (!provider || !conn) throw new Error('no connection opened');
  // No user database is bound: the test hands the connection its writer.
  conn.parts.writer = writer;
  return { provider, conn, doc: provider.doc, state: () => latest };
}

const transportOf = (state: ReturnType<typeof useYjsConnection>) => (state?.phase === 'ready' ? state.transport : null);

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** A socket attempt that never syncs, run out to the deadline: HTTP takes over. */
async function enterHttp(provider: MockProvider) {
  await act(async () => provider.openSocket());
  await advance(5_000);
}

/** A local edit, as the editor makes it: an update whose origin is not the provider. */
const edit = (doc: Y.Doc, text: string) => act(async () => doc.getText('t').insert(doc.getText('t').length, text));

/** The socket's full handshake, saved by the relay: the ledger proves the whole document by itself. */
const socketHandshake = (provider: MockProvider) =>
  act(async () => {
    provider.openSocket();
    provider.sendSync(0);
    provider.receiveStep2();
    provider.sendSync(1);
    provider.messageHandlers[5]?.(undefined, undefined, provider, true, 5);
  });

const refusal = (status: 400 | 403 | 404 | 409 | 429 | 503, members?: Record<string, string | null>) =>
  new ApiError({ status, type: 'refused', ...members });

/** A promise a test settles by hand: a request in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
  online = true;
  visibility = 'visible';
  server.doc = new Y.Doc();
  server.doc.getText('t').insert(0, 'stored. ');
  server.generation = 'gen-1';
  server.pushes = [];
  pullYjsDocument.mockClear();
  pushYjsUpdate.mockClear();
  warning.mockClear();
  for (const fn of [writer.append, writer.prove, writer.park]) fn.mockClear();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.useRealTimers();
});

describe('yjs over HTTP: the switch', () => {
  it('must not leave the relay out of reach unsynced: no sync 5 s after the socket started, while online, pulls, then runs over HTTP', async () => {
    const { provider, conn, doc, state } = await mountConnection();
    await act(async () => provider.openSocket());

    await advance(4_999);
    expect(pullYjsDocument).not.toHaveBeenCalled();
    expect(state()?.phase).not.toBe('ready');

    await advance(1);
    expect(pullYjsDocument).toHaveBeenCalledOnce();
    expect(transportOf(state())).toBe('http');
    expect(state()?.phase).toBe('ready');
    // The pull is the handshake's answer: the server's document and its generation.
    expect(doc.getText('t').toString()).toBe('stored. ');
    expect(conn.generation).toBe('gen-1');
    expect(writer.append).toHaveBeenCalledWith(expect.any(Uint8Array), false, undefined);
  });
});

describe('yjs over HTTP: the ledger', () => {
  it("must not report clean or prove rows before the server's 200: the handshake post proves them, and each later post holds unsynced until its own", async () => {
    const { provider, doc, state } = await mountConnection();
    await act(async () => provider.openSocket());
    await edit(doc, 'typed while the relay was down');
    const handshake = deferred<void>();
    pushYjsUpdate.mockImplementationOnce(async (options) => {
      await handshake.promise;
      return appendToServer(options);
    });

    await advance(5_000);
    expect(pushYjsUpdate).toHaveBeenCalledOnce();
    expect(writer.prove).not.toHaveBeenCalled();
    expect(state()?.unsaved).toBe(true);

    await act(async () => handshake.resolve());
    expect(server.doc.getText('t').toString()).toBe(doc.getText('t').toString());
    expect(writer.prove).toHaveBeenCalledWith(expect.objectContaining({ type: 'handshake', applied: { upTo: 0, ids: new Set() } }));
    // Turning clean proves this tab's own rows too.
    expect(writer.prove).toHaveBeenLastCalledWith({ type: 'clean' });
    expect(state()?.unsaved).toBe(false);

    const later = deferred<void>();
    pushYjsUpdate.mockImplementationOnce(async (options) => {
      await later.promise;
      return appendToServer(options);
    });
    await edit(doc, ' and later');
    await advance(500);
    expect(pushYjsUpdate).toHaveBeenCalledTimes(2);
    expect(state()?.unsaved).toBe(true);

    await act(async () => later.resolve());
    expect(state()?.unsaved).toBe(false);
  });
});

describe('yjs over HTTP: final answers', () => {
  /** HTTP mode with one unsaved edit, whose post the given answer refuses. */
  async function refusedEdit(error: unknown) {
    const mounted = await mountConnection();
    await enterHttp(mounted.provider);
    pushYjsUpdate.mockRejectedValueOnce(error);
    await edit(mounted.doc, 'edit');
    await advance(500);
    return mounted;
  }

  it('must not drop or retry edits the routes refuse for good: each final answer parks them under the reason it names', async () => {
    const answers = [
      [refusal(404), 'deleted'],
      [refusal(403), 'denied'],
      [refusal(400), 'refused'],
      [refusal(409, { generation: 'gen-2' }), 'replaced'],
    ] as const;

    for (const [error, reason] of answers) {
      pushYjsUpdate.mockClear();
      writer.park.mockClear();
      await refusedEdit(error);
      await advance(120_000);

      expect(writer.park, reason).toHaveBeenCalledExactlyOnceWith(reason);
      expect(pushYjsUpdate, reason).toHaveBeenCalledOnce();
      await act(async () => root?.unmount());
      root = undefined;
    }
  });

  it('pulls on a 409 with no document, which seeds it, then posts again', async () => {
    const { state } = await refusedEdit(refusal(409, { generation: null }));

    expect(pullYjsDocument).toHaveBeenCalledTimes(2);
    expect(pushYjsUpdate).toHaveBeenCalledTimes(2);
    expect(server.doc.getText('t').toString()).toBe('stored. edit');
    expect(state()?.unsaved).toBe(false);
  });

  it('backs off on 429 and 5xx: the post goes again after 1 s, then 2 s, and the status stays', async () => {
    const { provider, doc, state } = await mountConnection();
    await enterHttp(provider);
    pushYjsUpdate.mockRejectedValueOnce(refusal(429)).mockRejectedValueOnce(refusal(503));

    await edit(doc, 'edit');
    await advance(500);
    expect(pushYjsUpdate).toHaveBeenCalledTimes(1);
    await advance(999);
    expect(pushYjsUpdate).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(pushYjsUpdate).toHaveBeenCalledTimes(2);
    await advance(2_000);
    expect(pushYjsUpdate).toHaveBeenCalledTimes(3);
    expect(state()?.unsaved).toBe(false);
    expect(state()?.phase).not.toBe('ended');
  });
});

describe('yjs over HTTP: chunks', () => {
  it('must not post more than 512 KB at once: a backlog goes as batches then a final diff, and an edit over it waits for the socket', async () => {
    const { provider, doc, state } = await mountConnection();
    await enterHttp(provider);

    // Offline, the edits wait for the next handshake.
    await act(async () => onlineListener?.(false));
    for (let i = 0; i < 3; i++) await edit(doc, String(i).repeat(200_000));
    await act(async () => onlineListener?.(true));
    await enterHttp(provider);

    expect(server.pushes).toHaveLength(3);
    expect(server.doc.getText('t').toString()).toBe(doc.getText('t').toString());
    expect(state()?.unsaved).toBe(false);

    // One edit over the cap cannot go over HTTP at all: the socket saves it.
    await edit(doc, 'x'.repeat(httpChunkBytes + 1));
    await advance(2_000);
    expect(server.pushes).toHaveLength(3);
    expect(state()?.unsaved).toBe(true);

    await socketHandshake(provider);
    expect(transportOf(state())).toBe('ws');
    expect(state()?.unsaved).toBe(false);
    expect(server.pushes.every((update) => update.length <= httpChunkBytes)).toBe(true);
  });
});

describe('yjs over HTTP: pulls', () => {
  it("pulls peers' edits every 10 s while an editor holds the connection and the tab is visible", async () => {
    const { provider, doc } = await mountConnection();
    await enterHttp(provider);
    expect(pullYjsDocument).toHaveBeenCalledTimes(1);

    server.doc.getText('t').insert(server.doc.getText('t').length, 'from a peer');
    await advance(10_000);
    expect(pullYjsDocument).toHaveBeenCalledTimes(2);
    expect(doc.getText('t').toString()).toBe('stored. from a peer');

    visibility = 'hidden';
    await advance(30_000);
    expect(pullYjsDocument).toHaveBeenCalledTimes(2);

    // Back in view: a pull at once, then the cadence again.
    visibility = 'visible';
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(pullYjsDocument).toHaveBeenCalledTimes(3);
  });
});

describe('yjs over HTTP: back to the socket', () => {
  it('must not disconnect the provider or remount the editor across ws, http and ws again', async () => {
    const { provider, state } = await mountConnection();
    await act(async () => provider.openSocket());
    await act(async () => provider.receiveStep2());
    const { awareness, fragment } = state() ?? {};

    await act(async () => provider.dropSocket());
    await enterHttp(provider);
    expect(transportOf(state())).toBe('http');
    await act(async () => provider.receiveStep2());
    expect(transportOf(state())).toBe('ws');

    expect(provider.disconnect).not.toHaveBeenCalled();
    expect(provider.destroy).not.toHaveBeenCalled();
    expect(providers.at(-1)).toBe(provider);
    expect(state()?.awareness).toBe(awareness);
    expect(state()?.fragment).toBe(fragment);
    expect(state()?.rebuilds).toBe(0);
  });
});

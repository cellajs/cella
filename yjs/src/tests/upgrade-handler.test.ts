// review:unreviewed

import { type Socket, connect as tcpConnect } from 'node:net';
import type { Duplex } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { appConfig } from 'shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket as WsWebSocket } from 'ws';
import { heldBy } from '../collab/tenant-parts';
import { resourceLimits } from '../constants';
import { createExpiredToken, createSignedToken, deferred, openSocket, recordCrashes, startRelayServer, until } from './helpers';

// `authorizeDocument` allows the requested document; `hold` keeps it pending, `error` fails it like a database outage.
const authorizeGate: { delayMs: number; allowed: boolean; deleted: boolean; hold: Promise<void> | null; error: Error | null } = {
  delayMs: 0,
  allowed: true,
  deleted: false,
  hold: null,
  error: null,
};
vi.mock('../data/permissions', () => ({
  authorizeDocument: vi.fn(async (_userId: string, requested: unknown) => {
    if (authorizeGate.hold) await authorizeGate.hold;
    if (authorizeGate.delayMs) await new Promise((resolve) => setTimeout(resolve, authorizeGate.delayMs));
    if (authorizeGate.error) throw authorizeGate.error;
    if (authorizeGate.deleted) return 'deleted';
    return authorizeGate.allowed ? { doc: requested } : 'denied';
  }),
}));
const applied: { type: number; authorized: boolean; body: number }[] = [];
// `hold` keeps every frame's apply pending, as a slow database call does.
const applyGate: { hold: Promise<void> | null } = { hold: null };
// A frame starting with 0xff makes the relay throw.
vi.mock('../collab/relay', () => ({
  peekMessageType: (data: Uint8Array) => {
    if (data[0] === 0xff) throw new Error('relay failure');
    return data.length === 0 ? null : data[0];
  },
  refuseFrame: (_doc: unknown, _userId: string, ws: { close: (code: number, reason: string) => void }) => ws.close(4400, 'Malformed frame'),
  applyFrame: vi.fn(async (ctx: { doc: unknown }, _doc: unknown, _ws: unknown, data: Uint8Array) => {
    if (applyGate.hold) await applyGate.hold;
    // A slow first frame: later frames must still apply after it, in order.
    if (data[2] === 1) await new Promise((resolve) => setTimeout(resolve, 30));
    applied.push({ type: data[0], authorized: ctx.doc !== null, body: data[2] });
  }),
  sendPresence: vi.fn(),
}));
vi.mock('../collab/sessions', () => ({ joinCollab: vi.fn(), leaveCollab: vi.fn() }));
vi.mock('../server/rate-limiter', () => ({ checkConnectionRate: vi.fn(async () => true) }));
// A test lowers every tenant's part of one whole, named by its value in `resourceLimits`.
const lowerParts = vi.hoisted(() => new Map<number, number>());
vi.mock('shared/tenant-part', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared/tenant-part')>();
  return { tenantPartOf: (whole: number) => lowerParts.get(whole) ?? actual.tenantPartOf(whole) };
});

const { checkConnectionRate } = await import('../server/rate-limiter');
const { applyFrame } = await import('../collab/relay');

const relay = await startRelayServer();
const { baseUrl, port, wss } = relay;
/** The server's side of every upgrade request, in arrival order. */
const upgradeSockets: Duplex[] = [];
relay.httpServer.on('upgrade', (_req, socket) => upgradeSockets.push(socket));

afterAll(() => relay.close());

/** Settles on a stable open socket, a close code or an HTTP-level error; `origin` is the page a browser names. */
function connect(path: string, origin?: string): Promise<{ ws: WsWebSocket; closeCode?: number; closeReason?: string; error?: Error }> {
  return new Promise((resolve, reject) => {
    const ws = new WsWebSocket(`${baseUrl}${path}`, { origin });
    const timeout = setTimeout(() => reject(new Error('Connection timeout')), 5000);
    ws.on('open', () => {
      setTimeout(() => {
        if (ws.readyState === WsWebSocket.OPEN) {
          clearTimeout(timeout);
          resolve({ ws });
        }
      }, 100);
    });
    ws.on('close', (code, reason) => {
      clearTimeout(timeout);
      resolve({ ws, closeCode: code, closeReason: reason.toString() });
    });
    ws.on('error', (error) => {
      clearTimeout(timeout);
      resolve({ ws, error });
    });
  });
}

describe('setupUpgradeHandler', () => {
  it('closes an expired token after the handshake with 4001, so a browser client sees the code', async () => {
    const token = createExpiredToken('user-1');
    const { closeCode, closeReason, error } = await connect(`/entity-1?token=${token}`);

    expect(error).toBeUndefined();
    expect(closeCode).toBe(4001);
    expect(closeReason).toBe('Invalid or expired token');
  });

  it('must not open a connection via a token another key signed: it closes with 4001 after the handshake', async () => {
    // Every signature verifyYjsToken refuses (a relay-secret MAC included, yjs-token.test.ts) takes this one path.
    const token = createSignedToken({ userId: 'user-1', keyMaterial: 'another-key-material-of-32-characters' });
    const { closeCode, closeReason } = await connect(`/entity-1?token=${token}`);

    expect(closeCode).toBe(4001);
    expect(closeReason).toBe('Invalid or expired token');
  });

  it('still refuses a missing token at the HTTP level', async () => {
    const { error, closeCode } = await connect('/entity-1');

    expect(closeCode).toBeUndefined();
    expect(error?.message).toContain('400');
  });

  it('must not open a document with a token for another entity', async () => {
    const token = createSignedToken({ userId: 'user-1', entityId: 'entity-2' });
    const { error, closeCode } = await connect(`/entity-1?token=${token}`);

    expect(closeCode).toBeUndefined();
    expect(error?.message).toContain('403');
  });

  it('must not keep a socket open past its token expiry', async () => {
    const expiring = createSignedToken({ userId: 'user-1', exp: Date.now() + 400 });
    const lasting = createSignedToken({ userId: 'user-1' });
    const [short, long] = await Promise.all([expiring, lasting].map((token) => openSocket(`${baseUrl}/entity-1?token=${token}`)));

    // The client refetches its token on 4001 and reconnects; revoked access gets no new token.
    expect(await short.closed).toEqual({ code: 4001, reason: 'Token expired' });
    // Positive control: a socket whose token is still valid stays open.
    expect(long.ws.readyState).toBe(WsWebSocket.OPEN);
    long.ws.close();
  });

  it('must not open a socket from a page of another site, whatever token it carries', async () => {
    const path = `/entity-1?token=${createSignedToken({ userId: 'user-1' })}`;

    for (const origin of ['https://evil.example', 'null']) {
      const { error, closeCode } = await connect(path, origin);
      expect(closeCode, origin).toBeUndefined();
      expect(error?.message, origin).toContain('403');
    }

    // Positive control: a page of the app opens the socket.
    const { ws, error } = await connect(path, new URL(appConfig.frontendUrl).origin);
    expect(error).toBeUndefined();
    expect(ws.readyState).toBe(WsWebSocket.OPEN);
    ws.close();
  });

  // The load balancer forwards `/yjs` unstripped; an id that only starts like the prefix stays whole.
  it.each([
    ['/entity-1', 'entity-1'],
    ['/yjs/entity-1', 'entity-1'],
    ['/yjs-doc-1', 'yjs-doc-1'],
  ])('accepts a valid token on %s', async (path, entityId) => {
    const token = createSignedToken({ userId: 'user-1', entityId });
    const { ws, closeCode, error } = await connect(`${path}?token=${token}`);

    expect(error).toBeUndefined();
    expect(closeCode).toBeUndefined();
    expect(ws.readyState).toBe(WsWebSocket.OPEN);
    ws.close();
  });
});

/** An upgrade over plain TCP, which a test can reset at any moment; `response` is the head the server sent, if any. */
function rawUpgrade(target: string, { halfOpen = false } = {}): { client: Socket; response: Promise<string> } {
  const client = tcpConnect({ port, host: '127.0.0.1', allowHalfOpen: halfOpen });
  client.on('error', () => {});
  let received = '';
  const response = new Promise<string>((resolve) => {
    client.on('data', (chunk) => {
      received += chunk.toString('latin1');
      if (received.includes('\r\n\r\n')) resolve(received);
    });
    client.on('close', () => resolve(received));
    // A server that never answers resolves as silence.
    setTimeout(() => resolve(received), 2000);
  });
  const lines = [
    `GET ${target} HTTP/1.1`,
    `Host: 127.0.0.1:${port}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
    'Sec-WebSocket-Version: 13',
  ];
  client.write(`${lines.join('\r\n')}\r\n\r\n`);
  return { client, response };
}

describe('setupUpgradeHandler: a peer that resets or garbles the handshake', () => {
  const crashes = recordCrashes();
  const settle = () => sleep(50);

  /** Positive control for each case: the server still accepts a valid connection. */
  async function expectStillServing() {
    const token = createSignedToken({ userId: 'user-1' });
    const { ws, closeCode, error } = await connect(`/entity-1?token=${token}`);
    expect(error).toBeUndefined();
    expect(closeCode).toBeUndefined();
    ws.close();
  }

  it('must not crash the process via a connection reset while the upgrade waits on the rate limiter', async () => {
    const limiter = deferred();
    const calls = vi.mocked(checkConnectionRate).mock.calls.length;
    vi.mocked(checkConnectionRate).mockImplementationOnce(async () => {
      await limiter.promise;
      return true;
    });
    const seen = upgradeSockets.length;
    const token = createSignedToken({ userId: 'user-1' });
    const { client } = rawUpgrade(`/entity-1?token=${token}`);
    await until(() => vi.mocked(checkConnectionRate).mock.calls.length > calls && upgradeSockets.length > seen);
    const serverSide = upgradeSockets[seen];

    client.resetAndDestroy();
    await until(() => serverSide.destroyed);
    limiter.release();
    await settle();

    expect(crashes).toEqual([]);
    expect(wss.clients.size).toBe(0);
    await expectStillServing();
  });

  it('must not crash the process via a connection reset after a refused upgrade', async () => {
    const seen = upgradeSockets.length;
    // No token: refused at the HTTP level, to a peer that never closes its side of the connection.
    const { client, response } = rawUpgrade('/entity-1', { halfOpen: true });
    expect((await response).split('\r\n')[0]).toBe('HTTP/1.1 400 Bad Request');
    const serverSide = upgradeSockets[seen];
    // The refusal ends the connection itself: a peer that never closes cannot hold the socket open.
    await until(() => serverSide.destroyed);

    client.resetAndDestroy();
    await settle();

    expect(crashes).toEqual([]);
    await expectStillServing();
  });

  it('must not crash the process via a malformed frame on a socket refused for its token', async () => {
    const token = createExpiredToken('user-1');
    const { client, response } = rawUpgrade(`/entity-1?token=${token}`);
    expect((await response).split('\r\n')[0]).toBe('HTTP/1.1 101 Switching Protocols');

    // An unmasked frame: `ws` refuses every client frame without a mask and emits 'error' on the socket.
    client.write(Buffer.from([0x82, 0x00]));
    await settle();

    expect(crashes).toEqual([]);
    client.destroy();
    await expectStillServing();
  });

  it('must not crash the process via a frame the relay throws on: only its socket closes, with 1011', async () => {
    const token = createSignedToken({ userId: 'user-1', entityId: 'entity-throw' });
    const { ws, closed } = await openSocket(`${baseUrl}/entity-throw?token=${token}`);

    ws.send(new Uint8Array([0xff, 0]));
    const outcome = await Promise.race([closed, sleep(1000, 'still open')]);

    expect(outcome).toEqual({ code: 1011, reason: 'Frame handling failed' });
    expect(crashes).toEqual([]);
    await expectStillServing();
  });

  it('must not leave a socket open or reject the handler via a request target no URL can hold', async () => {
    const seen = upgradeSockets.length;
    const token = createSignedToken({ userId: 'user-1' });
    const { response } = rawUpgrade(`//[/entity-1?token=${token}`);

    expect((await response).split('\r\n')[0]).toBe('HTTP/1.1 400 Bad Request');
    await until(() => upgradeSockets[seen]?.destroyed === true);
    await settle();
    expect(crashes).toEqual([]);
    await expectStillServing();
  });
});

describe('setupConnectionHandler: per-socket ordering', () => {
  /** Frames the server's sockets received, counted apart from the handler, so a test knows they arrived. */
  let framesReceived = 0;

  beforeAll(() => {
    wss.on('connection', (ws) => ws.on('message', () => framesReceived++));
  });

  afterEach(() => {
    applied.length = 0;
    authorizeGate.delayMs = 0;
    authorizeGate.allowed = true;
    authorizeGate.deleted = false;
    authorizeGate.hold = null;
    authorizeGate.error = null;
    applyGate.hold = null;
    lowerParts.clear();
  });

  it('sync frames sent before authorization wait for it and then apply in arrival order, one at a time', async () => {
    const authorization = deferred();
    authorizeGate.hold = authorization.promise;
    const before = framesReceived;
    const token = createSignedToken({ userId: 'user-1', entityId: 'entity-order' });
    const { ws } = await openSocket(`${baseUrl}/entity-order?token=${token}`);

    // Three sync frames, the first slow to apply, and one awareness frame, all before authorization settles.
    ws.send(new Uint8Array([0, 2, 1]));
    ws.send(new Uint8Array([0, 2, 2]));
    ws.send(new Uint8Array([1, 0, 9]));
    ws.send(new Uint8Array([0, 2, 3]));
    await until(() => framesReceived === before + 4);
    // Nothing ran before authorization: sync frames are held, and so is the presence frame.
    expect(applied).toEqual([]);

    authorization.release();
    await until(() => applied.length === 4);
    // The join relays the held presence first, then the queue applies the sync frames.
    expect(applied).toEqual([
      { type: 1, authorized: true, body: 9 },
      { type: 0, authorized: true, body: 1 },
      { type: 0, authorized: true, body: 2 },
      { type: 0, authorized: true, body: 3 },
    ]);

    ws.send(new Uint8Array([1, 0, 8]));
    await until(() => applied.length === 5);
    expect(applied.at(-1)).toEqual({ type: 1, authorized: true, body: 8 });
    ws.close();
  });

  /** An authorized socket of the tenant whose first sync frame stays pending, with `mebibytes` sync frames of 1 MiB sent behind it. */
  async function queueBehindSlowFrame(tenantId: string, mebibytes: number) {
    const slow = deferred();
    applyGate.hold = slow.promise;
    const token = createSignedToken({ userId: 'user-1', entityId: `entity-${tenantId}`, tenantId });
    const socket = await openSocket(`${baseUrl}/entity-${tenantId}?token=${token}`);
    const calls = vi.mocked(applyFrame).mock.calls.length;
    socket.ws.send(new Uint8Array([0, 2, 0]));
    await until(() => vi.mocked(applyFrame).mock.calls.length > calls);
    for (let i = 0; i < mebibytes; i++) socket.ws.send(new Uint8Array(1024 * 1024));
    return { ...socket, slow };
  }
  const stillOpen = (closed: Promise<unknown>) => Promise.race([closed, sleep(2000, 'still open')]);

  it('must not let one socket queue without bound behind a slow frame: past its own cap it closes with 1011', async () => {
    const { closed, slow } = await queueBehindSlowFrame('tenant-slow', resourceLimits.socket.maxQueuedBytes / (1024 * 1024) + 1);

    expect(await stillOpen(closed)).toEqual({ code: 1011, reason: 'Too many queued frames' });
    slow.release();
    await until(() => heldBy('tenant-slow') === undefined);
  });

  it("must not let one tenant's queued frames crowd out another's: past its part it closes with 1013, another tenant's frame is queued", async () => {
    lowerParts.set(resourceLimits.relay.maxQueuedBytes, 2 * 1024 * 1024);
    const crowd = await queueBehindSlowFrame('tenant-crowd', 3);
    expect(await stillOpen(crowd.closed)).toEqual({ code: 1013, reason: 'Tenant at its part of queued frames' });

    const calm = await queueBehindSlowFrame('tenant-calm', 1);
    await until(() => (heldBy('tenant-calm')?.queuedBytes ?? 0) > 1024 * 1024);
    crowd.slow.release();
    calm.slow.release();
    calm.ws.close();
    await until(() => heldBy('tenant-crowd') === undefined && heldBy('tenant-calm') === undefined);
  });

  it("must not let one tenant's sockets take the relay: past its part the upgrade answers 429, another tenant's opens", async () => {
    lowerParts.set(resourceLimits.relay.maxSockets, 1);
    const open = (tenantId: string) => connect(`/entity-1?token=${createSignedToken({ userId: 'user-1', tenantId })}`);
    const first = await open('tenant-many');
    const refused = await open('tenant-many');
    const other = await open('tenant-few');

    expect(refused.error?.message).toContain('429');
    expect([first.error, first.closeCode, other.error, other.closeCode]).toEqual([undefined, undefined, undefined, undefined]);
    first.ws.close();
    other.ws.close();
    await until(() => heldBy('tenant-many') === undefined && heldBy('tenant-few') === undefined);
  });

  it("must not leave a socket's frames charged to its tenant once they ran, nor its place once it closed", async () => {
    const token = createSignedToken({ userId: 'user-1', entityId: 'entity-charged', tenantId: 'tenant-charged' });
    const { ws, closed } = await openSocket(`${baseUrl}/entity-charged?token=${token}`);
    for (let i = 0; i < 3; i++) ws.send(new Uint8Array([0, 2, 7]));
    await until(() => applied.length === 3 && heldBy('tenant-charged')?.queuedBytes === 0);
    expect(heldBy('tenant-charged')).toEqual({ sockets: 1, queuedBytes: 0, unsentBytes: 0 });

    ws.close();
    await closed;
    await until(() => heldBy('tenant-charged') === undefined);
  });

  it('denied authorization closes the socket and never applies the queued sync frames', async () => {
    const authorization = deferred();
    authorizeGate.hold = authorization.promise;
    authorizeGate.allowed = false;
    const before = framesReceived;
    const token = createSignedToken({ userId: 'user-1', entityId: 'entity-denied' });
    const { ws, closed } = await openSocket(`${baseUrl}/entity-denied?token=${token}`);
    ws.send(new Uint8Array([0, 2, 5]));
    await until(() => framesReceived === before + 1);

    authorization.release();
    expect(await closed).toEqual({ code: 4003, reason: 'Access denied' });
    await sleep(60);
    expect(applied.filter((frame) => frame.type === 0)).toHaveLength(0);
  });

  it('closes the open socket of a deleted entity with 4410, a close frame the client reads, and never applies its queued frames', async () => {
    const authorization = deferred();
    authorizeGate.hold = authorization.promise;
    authorizeGate.deleted = true;
    const before = framesReceived;
    const token = createSignedToken({ userId: 'user-1', entityId: 'entity-deleted' });
    // The upgrade succeeds: a refused upgrade reaches a browser as 1006, which it treats as transient.
    const { ws, closed } = await openSocket(`${baseUrl}/entity-deleted?token=${token}`);
    ws.send(new Uint8Array([0, 2, 7]));
    await until(() => framesReceived === before + 1);

    authorization.release();
    expect(await closed).toEqual({ code: 4410, reason: 'Entity deleted' });
    await sleep(60);
    expect(applied.filter((frame) => frame.type === 0)).toHaveLength(0);
  });

  it('must not leave a socket open when its authorization fails: it closes with 4503 and its queued frames never apply', async () => {
    const authorization = deferred();
    authorizeGate.hold = authorization.promise;
    authorizeGate.error = new Error('ECONNREFUSED');
    const before = framesReceived;
    const token = createSignedToken({ userId: 'user-1', entityId: 'entity-unavailable' });
    const { ws, closed } = await openSocket(`${baseUrl}/entity-unavailable?token=${token}`);
    ws.send(new Uint8Array([0, 2, 6]));
    await until(() => framesReceived === before + 1);

    authorization.release();
    const outcome = await Promise.race([closed, sleep(1000, 'still open')]);
    expect(outcome).toEqual({ code: 4503, reason: 'Authorization unavailable' });
    await sleep(60);
    expect(applied).toHaveLength(0);
  });
});

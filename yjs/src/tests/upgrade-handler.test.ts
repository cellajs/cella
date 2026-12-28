// review:unreviewed

import { type Socket, connect as tcpConnect } from 'node:net';
import type { Duplex } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { appConfig } from 'shared';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket as WsWebSocket } from 'ws';
import { heldBy } from '../collab/tenant-limits';
import { resourceLimits } from '../constants';
import { createExpiredToken, createSignedToken, deferred, openSocket, recordCrashes, startRelayServer, until } from './helpers';

const applied: { type: number; body: number }[] = [];
// `hold` keeps every frame's apply pending, as a slow database call does.
const applyGate: { hold: Promise<void> | null } = { hold: null };
// A frame starting with 0xff makes the relay throw.
vi.mock('../collab/relay', () => ({
  peekMessageType: (data: Uint8Array) => {
    if (data[0] === 0xff) throw new Error('relay failure');
    return data.length === 0 ? null : data[0];
  },
  rejectFrame: (_doc: unknown, _userId: string, ws: { close: (code: number, reason: string) => void }) => ws.close(4400, 'Malformed frame'),
  applyFrame: vi.fn(async (_ctx: unknown, _ws: unknown, data: Uint8Array) => {
    if (applyGate.hold) await applyGate.hold;
    applied.push({ type: data[0], body: data[2] });
  }),
  sendPresence: vi.fn(),
}));
vi.mock('../collab/sessions', () => ({ joinCollab: vi.fn(), leaveCollab: vi.fn() }));
vi.mock('../server/rate-limiter', () => ({ checkConnectionRate: vi.fn(async () => true) }));
// A test lowers every tenant's part of one whole, identified by its value in `resourceLimits`.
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

/** Settles on a stable open socket, a close code or an HTTP-level error; `origin` is the page a browser identifies. */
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
    // Every signature verifyYjsToken rejects (a relay-secret MAC included, yjs-token.test.ts) takes this one path.
    const token = createSignedToken({ userId: 'user-1', keyMaterial: 'another-key-material-of-32-characters' });
    const { closeCode, closeReason } = await connect(`/entity-1?token=${token}`);

    expect(closeCode).toBe(4001);
    expect(closeReason).toBe('Invalid or expired token');
  });

  it('still rejects a missing token at the HTTP level', async () => {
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
    // A server that never responds resolves as silence.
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

  it('must not crash the process via a connection reset after a rejected upgrade', async () => {
    const seen = upgradeSockets.length;
    // No token: rejected at the HTTP level, to a peer that never closes its side of the connection.
    const { client, response } = rawUpgrade('/entity-1', { halfOpen: true });
    expect((await response).split('\r\n')[0]).toBe('HTTP/1.1 400 Bad Request');
    const serverSide = upgradeSockets[seen];
    // The rejection ends the connection itself: a peer that never closes cannot hold the socket open.
    await until(() => serverSide.destroyed);

    client.resetAndDestroy();
    await settle();

    expect(crashes).toEqual([]);
    await expectStillServing();
  });

  it('must not crash the process via a malformed frame on a socket rejected for its token', async () => {
    const token = createExpiredToken('user-1');
    const { client, response } = rawUpgrade(`/entity-1?token=${token}`);
    expect((await response).split('\r\n')[0]).toBe('HTTP/1.1 101 Switching Protocols');

    // An unmasked frame: `ws` rejects every client frame without a mask and emits 'error' on the socket.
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

describe('setupConnectionHandler: queued frames', () => {
  afterEach(() => {
    applied.length = 0;
    applyGate.hold = null;
    lowerParts.clear();
  });

  /** A socket of the tenant whose first sync frame stays pending, with `mebibytes` sync frames of 1 MiB sent behind it. */
  async function queueBehindSlowFrame(organizationId: string, mebibytes: number) {
    const slow = deferred();
    applyGate.hold = slow.promise;
    const token = createSignedToken({ userId: 'user-1', entityId: `entity-${organizationId}`, organizationId });
    const socket = await openSocket(`${baseUrl}/entity-${organizationId}?token=${token}`);
    const calls = vi.mocked(applyFrame).mock.calls.length;
    socket.ws.send(new Uint8Array([0, 2, 0]));
    await until(() => vi.mocked(applyFrame).mock.calls.length > calls);
    for (let i = 0; i < mebibytes; i++) socket.ws.send(new Uint8Array(1024 * 1024));
    return { ...socket, slow };
  }
  const stillOpen = (closed: Promise<unknown>) => Promise.race([closed, sleep(2000, 'still open')]);

  it('must not let one socket queue without bound behind a slow frame: past its own cap it closes with 1011', async () => {
    const { closed, slow } = await queueBehindSlowFrame('org-slow', resourceLimits.socket.maxQueuedBytes / (1024 * 1024) + 1);

    expect(await stillOpen(closed)).toEqual({ code: 1011, reason: 'Too many queued frames' });
    slow.release();
    await until(() => heldBy('org-slow') === undefined);
  });

  it("must not let one tenant's queued frames crowd out another's: past its part it closes with 1013, another tenant's frame is queued", async () => {
    lowerParts.set(resourceLimits.relay.maxQueuedBytes, 2 * 1024 * 1024);
    const crowd = await queueBehindSlowFrame('org-crowd', 3);
    expect(await stillOpen(crowd.closed)).toEqual({ code: 1013, reason: 'Tenant at its part of queued frames' });

    const calm = await queueBehindSlowFrame('org-calm', 1);
    await until(() => (heldBy('org-calm')?.queuedBytes ?? 0) > 1024 * 1024);
    crowd.slow.release();
    calm.slow.release();
    calm.ws.close();
    await until(() => heldBy('org-crowd') === undefined && heldBy('org-calm') === undefined);
  });

  it("must not let one tenant's sockets take the relay: past its part the upgrade returns 429, another tenant's opens", async () => {
    lowerParts.set(resourceLimits.relay.maxSockets, 1);
    const open = (organizationId: string) => connect(`/entity-1?token=${createSignedToken({ userId: 'user-1', organizationId })}`);
    const first = await open('org-many');
    const rejected = await open('org-many');
    const other = await open('org-few');

    expect(rejected.error?.message).toContain('429');
    expect([first.error, first.closeCode, other.error, other.closeCode]).toEqual([undefined, undefined, undefined, undefined]);
    first.ws.close();
    other.ws.close();
    await until(() => heldBy('org-many') === undefined && heldBy('org-few') === undefined);
  });

  it("must not leave a socket's frames charged to its tenant once they ran, nor its place once it closed", async () => {
    const token = createSignedToken({ userId: 'user-1', entityId: 'entity-charged', organizationId: 'org-charged' });
    const { ws, closed } = await openSocket(`${baseUrl}/entity-charged?token=${token}`);
    for (let i = 0; i < 3; i++) ws.send(new Uint8Array([0, 2, 7]));
    await until(() => applied.length === 3 && heldBy('org-charged')?.queuedBytes === 0);
    expect(heldBy('org-charged')).toEqual({ sockets: 1, queuedBytes: 0, unsentBytes: 0 });

    ws.close();
    await closed;
    await until(() => heldBy('org-charged') === undefined);
  });
});

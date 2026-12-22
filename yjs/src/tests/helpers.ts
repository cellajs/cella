// review:unreviewed

import { sign } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setImmediate as nextTurn } from 'node:timers/promises';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { YjsDocKey, YjsDocRef } from 'shared';
import type { YjsSeed } from 'shared/documents/yjs-seed';
import { yjsTokenSigningKey } from 'shared/documents/yjs-token';
import { testYjsTokenKeyMaterial } from 'shared/testing/yjs-token-keys';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { WebSocketServer, WebSocket as WsWebSocket } from 'ws';
import * as Y from 'yjs';
import type { AppendResult } from '#/modules/yjs/operations/append-yjs-update';
import type { CollabSocket } from '../collab/sessions';
import type { SocketContext } from '../server/upgrade';

interface TokenOptions {
  userId: string;
  entityType?: string;
  entityId?: string;
  tenantId?: string;
  organizationId?: string | null;
  exp?: number;
  /** Key material to sign with; defaults to the backend's test key, whose public half the relay holds. */
  keyMaterial?: string;
}

/** The token as the backend signs it: base64url payload and an Ed25519 signature over it. */
export function signPayload(payload: unknown, keyMaterial = testYjsTokenKeyMaterial): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = sign(null, Buffer.from(payloadB64), yjsTokenSigningKey(keyMaterial)).toString('base64url');
  return `${payloadB64}.${signature}`;
}

/** Generate a validly signed token for tests. */
export function createSignedToken(opts: string | TokenOptions, exp?: number): string {
  const o: TokenOptions = typeof opts === 'string' ? { userId: opts, exp } : opts;
  const payload = {
    userId: o.userId,
    entityType: o.entityType ?? 'attachment',
    entityId: o.entityId ?? 'entity-1',
    tenantId: o.tenantId ?? 'tenant-1',
    organizationId: o.organizationId ?? 'org-1',
    exp: o.exp ?? Date.now() + 30 * 60 * 1000,
  };
  return signPayload(payload, o.keyMaterial);
}

export function createExpiredToken(userId: string): string {
  return createSignedToken({ userId, exp: Date.now() - 1000 });
}

/** A document reference with defaults, in the shape a Yjs token's claims hold. */
export function mockDocRef(overrides?: Partial<YjsDocRef>): YjsDocRef {
  return { entityType: 'attachment', entityId: 'entity-1', tenantId: 'tenant-1', organizationId: 'org-1', ...overrides };
}

/** A socket's context for the document `doc`, as its Yjs token names it. */
export function mockSocketContext(overrides: { userId?: string; doc?: YjsDocRef } = {}): SocketContext {
  return {
    userId: overrides.userId ?? 'user-1',
    doc: overrides.doc ?? mockDocRef(),
    expiresAt: Date.now() + 30 * 60 * 1000,
    renewedAt: 0,
    awaitingReply: false,
    handshaken: false,
  };
}

/** The fake storage's key for a document. */
export const storageKey = ({ tenantId, entityType, entityId }: YjsDocKey) => `${tenantId}:${entityType}:${entityId}`;

const YMessage = { Sync: 0, Awareness: 1, SeedId: 4, Saved: 5, Refusal: 6, Renewal: 7 } as const;
const YSync = { Step1: 0, Step2: 1, Update: 2 } as const;

/** The relay's `Saved` frame: its message type and no body. */
export const savedFrame = Uint8Array.of(YMessage.Saved);

export function buildSyncStep1(stateVector: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, YMessage.Sync);
  encoding.writeVarUint(encoder, YSync.Step1);
  encoding.writeVarUint8Array(encoder, stateVector);
  return encoding.toUint8Array(encoder);
}

export function buildSyncUpdate(update: Uint8Array, syncType: number = YSync.Update): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, YMessage.Sync);
  encoding.writeVarUint(encoder, syncType);
  encoding.writeVarUint8Array(encoder, update);
  return encoding.toUint8Array(encoder);
}

/** A client's reply to the relay's Step1: the update the relay lacks, empty by default. */
export const buildSyncStep2 = (update: Uint8Array = Y.encodeStateAsUpdate(new Y.Doc())) => buildSyncUpdate(update, YSync.Step2);

/** The renewal frame the editor sends with a fresh token on its open socket. */
export const buildRenewal = (token: string) =>
  encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, YMessage.Renewal);
    encoding.writeVarString(encoder, token);
  });

/** The seed id a relay frame announces; null for any other frame. */
export function decodeSeedId(message: Uint8Array): string | null {
  const decoder = decoding.createDecoder(message);
  if (decoding.readVarUint(decoder) !== YMessage.SeedId) return null;
  return decoding.readVarString(decoder);
}

/** The refusal code a relay frame carries; null for any other frame. */
export function decodeRefusal(message: Uint8Array): number | null {
  const decoder = decoding.createDecoder(message);
  if (decoding.readVarUint(decoder) !== YMessage.Refusal) return null;
  return decoding.readVarUint(decoder);
}

/** The message types of the frames a socket received, in order. */
export const frameTypes = (sent: Uint8Array[]) => sent.map((frame) => decoding.readVarUint(decoding.createDecoder(frame)));

/** An awareness update as y-protocols encodes it: each entry's client id, clock and JSON state (null removes it). */
export function awarenessUpdate(...entries: { clientId: number; clock?: number; state?: unknown }[]): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, entries.length);
  for (const { clientId, clock = 1, state = { user: { name: `client ${clientId}`, color: '#3366CC' } } } of entries) {
    encoding.writeVarUint(encoder, clientId);
    encoding.writeVarUint(encoder, clock);
    encoding.writeVarString(encoder, JSON.stringify(state));
  }
  return encoding.toUint8Array(encoder);
}

/** The entries an awareness frame carries, each state parsed (null for a removal). */
export function awarenessEntries(message: Uint8Array): { clientId: number; clock: number; state: unknown }[] {
  const decoder = decoding.createDecoder(message);
  decoding.readVarUint(decoder); // MESSAGE_AWARENESS
  const update = decoding.createDecoder(decoding.readVarUint8Array(decoder));
  const entries: { clientId: number; clock: number; state: unknown }[] = [];
  for (let count = decoding.readVarUint(update); count > 0; count--) {
    entries.push({ clientId: decoding.readVarUint(update), clock: decoding.readVarUint(update), state: JSON.parse(decoding.readVarString(update)) });
  }
  return entries;
}

/** The client ids an awareness frame carries. */
export const awarenessClientIds = (message: Uint8Array) => awarenessEntries(message).map(({ clientId }) => clientId);

export function buildAwarenessMessage(data: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, YMessage.Awareness);
  encoding.writeVarUint8Array(encoder, data);
  return encoding.toUint8Array(encoder);
}

export function decodeSyncStep2(message: Uint8Array): Uint8Array {
  const decoder = decoding.createDecoder(message);
  decoding.readVarUint(decoder); // MESSAGE_SYNC
  decoding.readVarUint(decoder); // SYNC_STEP_2
  return decoding.readVarUint8Array(decoder);
}

export function decodeSyncStep1(message: Uint8Array): Uint8Array {
  const decoder = decoding.createDecoder(message);
  decoding.readVarUint(decoder); // MESSAGE_SYNC
  decoding.readVarUint(decoder); // SYNC_STEP_1
  return decoding.readVarUint8Array(decoder);
}

/** Lets chained promises (locks, fake storage gates) advance without moving timers. */
export async function flushMicrotasks(rounds = 50): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

/**
 * Minimal fake WebSocket for unit tests; `closed` records the close the relay sent, if any.
 * A socket made with `holds` keeps each send's callback, as a peer that stopped reading does, until `drain` runs them.
 */
export function mockWebSocket(overrides?: { readyState?: CollabSocket['readyState']; bufferedAmount?: number; holds?: boolean }): MockWebSocket {
  const held: Array<(err?: Error) => void> = [];
  return {
    readyState: overrides?.readyState ?? 1,
    OPEN: 1,
    bufferedAmount: overrides?.bufferedAmount ?? 0,
    sent: [],
    closed: null,
    terminated: false,
    send(data: Uint8Array, cb: (err?: Error) => void) {
      this.sent.push(data);
      if (overrides?.holds) held.push(cb);
      else cb();
    },
    drain() {
      for (const cb of held.splice(0)) cb();
    },
    close(code?: number, reason?: string) {
      this.closed = { code, reason };
      this.readyState = 2;
    },
    terminate() {
      this.terminated = true;
      this.readyState = 2;
    },
  };
}

export interface MockWebSocket extends CollabSocket {
  /** Writable: `close` and `terminate` set it to closing. */
  readyState: CollabSocket['readyState'];
  sent: Uint8Array[];
  closed: { code?: number; reason?: string } | null;
  terminated: boolean;
  /** Runs the send callbacks a socket made with `holds` kept. */
  drain: () => void;
}

/** Use at top level: vi.mock('../data/storage', () => storageMock()) */
export const storageMock = () => ({
  findDocument: vi.fn().mockResolvedValue(null),
  seedDocument: vi.fn().mockResolvedValue({ seedId: 'gen-1', base: new Uint8Array(), rows: [] }),
  appendUpdate: vi.fn().mockResolvedValue({ status: 'appended', id: 1 }),
  findLog: vi.fn().mockResolvedValue([]),
  foldLog: vi.fn().mockResolvedValue('ok'),
  discardLogRows: vi.fn().mockResolvedValue(undefined),
  retireDocument: vi.fn().mockResolvedValue(undefined),
  stampDocumentActive: vi.fn().mockResolvedValue({ exists: true, lastLogId: null }),
  findOrphanedLogs: vi.fn().mockResolvedValue([]),
  findDocumentRef: vi.fn().mockResolvedValue(null),
});

/** A logged row; `userId` is null for an outside write. */
interface FakeRow {
  id: number;
  payload: Uint8Array;
  userId: string | null;
  createdAt: string;
}

/**
 * In-memory stand-in for the storage module with its real append, read and compact semantics.
 * @param delay Per call name, a promise that holds the call open while the test interleaves another.
 */
export function fakeStorage(delay?: (call: string) => Promise<void> | undefined) {
  const bases = new Map<string, Uint8Array>();
  /** A base a test sets without a seed id reads as `gen-0`. */
  const seedIds = new Map<string, string>();
  const logs = new Map<string, FakeRow[]>();
  const descriptions = new Map<string, string | null>();
  const gone = new Set<string>();
  let nextId = 1;
  let seeds = 0;
  const key = storageKey;
  const wait = async (call: string) => {
    const p = delay?.(call);
    if (p) await p;
  };
  const row = (k: string) => {
    const state = bases.get(k);
    return state ? { state, seedId: seedIds.get(k) ?? 'gen-0' } : null;
  };
  const read = (k: string) => {
    const current = row(k);
    return current ? { seedId: current.seedId, base: current.state, rows: [...(logs.get(k) ?? [])] } : null;
  };
  const store = {
    bases,
    seedIds,
    logs,
    descriptions,
    gone,
    findDocument: vi.fn(async (doc: YjsDocKey) => {
      await wait('findDocument');
      return read(key(doc));
    }),
    seedDocument: vi.fn(async (doc: YjsDocRef, toSeed: (description: string | null) => YjsSeed) => {
      await wait('seedDocument');
      const k = key(doc);
      if (gone.has(k)) return null;
      if (!bases.has(k)) {
        bases.set(k, toSeed(descriptions.get(k) ?? null).state);
        seedIds.set(k, `gen-${++seeds}`);
      }
      return read(k);
    }),
    /** A test omits `seedId` to arrange a log; the relay passes one and appends only to that seed id's row. */
    appendUpdate: vi.fn(
      async (
        doc: YjsDocRef,
        userId: string | null,
        payload: Uint8Array,
        seedId?: string,
        _maxHeldBytes?: number,
        onLogged?: (id: number) => void,
      ): Promise<AppendResult> => {
        await wait('appendUpdate');
        const current = row(key(doc));
        if (seedId !== undefined && !current) return { status: 'no-document' };
        if (seedId !== undefined && current && current.seedId !== seedId) {
          return { status: 'reseeded', seedId: current.seedId };
        }
        const list = logs.get(key(doc)) ?? [];
        const id = nextId++;
        list.push({ id, payload, userId: userId || null, createdAt: new Date().toISOString() });
        logs.set(key(doc), list);
        onLogged?.(id);
        return { status: 'appended', id };
      },
    ),
    findLog: vi.fn(async (doc: YjsDocKey, seedId: string) => {
      await wait('findLog');
      const current = row(key(doc));
      return current?.seedId === seedId ? [...(logs.get(key(doc)) ?? [])] : null;
    }),
    foldLog: vi.fn(async (doc: YjsDocKey, merged: Uint8Array, ids: number[], seedId?: string) => {
      await wait('foldLog');
      const current = row(key(doc));
      if (!current) return 'retired' as const;
      if (seedId !== undefined && current.seedId !== seedId) return 'reseeded' as const;
      const log = logs.get(key(doc)) ?? [];
      if (ids.some((id) => !log.some((logged) => logged.id === id))) return 'overlap' as const;
      bases.set(key(doc), merged);
      logs.set(
        key(doc),
        log.filter((logged) => !ids.includes(logged.id)),
      );
      return 'ok' as const;
    }),
    discardLogRows: vi.fn(async (doc: YjsDocKey, ids: number[]) => {
      await wait('discardLogRows');
      logs.set(
        key(doc),
        (logs.get(key(doc)) ?? []).filter((row) => !ids.includes(row.id)),
      );
    }),
    retireDocument: vi.fn(async (doc: YjsDocKey) => {
      await wait('retireDocument');
      bases.delete(key(doc));
      seedIds.delete(key(doc));
      logs.delete(key(doc));
    }),
    stampDocumentActive: vi.fn(async (doc: YjsDocKey) => {
      await wait('stampDocumentActive');
      const log = logs.get(key(doc)) ?? [];
      return { exists: bases.has(key(doc)), lastLogId: bases.has(key(doc)) ? (log.at(-1)?.id ?? null) : null };
    }),
    findOrphanedLogs: vi.fn(async (): Promise<YjsDocRef[]> => []),
    findDocumentRef: vi.fn(async ({ entityType, entityId, tenantId }: YjsDocKey) => {
      await wait('findDocumentRef');
      return bases.has(key({ entityType, entityId, tenantId })) ? mockDocRef({ entityType, entityId, tenantId }) : null;
    }),
  };
  return store;
}

/** A one-shot gate: `release()` lets a held call continue. */
export function deferred(): { promise: Promise<void>; release: () => void } {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/** A Y.Doc update that sets `key` on the `data` map, from a fresh client. */
export function mapUpdate(key: string, value: unknown): Uint8Array {
  const doc = new Y.Doc();
  doc.getMap('data').set(key, value);
  return Y.encodeStateAsUpdate(doc);
}

/** A row logged before the relay refused updates Yjs cannot decode: no merge takes it. */
export const undecodableUpdate = new Uint8Array([1, 2, 3]);

/** Applies a state to a fresh doc and reads the `data` map. */
export function readMap(state: Uint8Array): Record<string, unknown> {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return doc.getMap('data').toJSON();
}

/** Polls until `check` holds, failing after `timeout` ms. */
export const until = (check: () => boolean | Promise<boolean>, timeout = 3000) => vi.waitUntil(check, { timeout, interval: 10 });

/** The relay's handlers on a loopback HTTP server, imported at call time so the calling file's module mocks apply. */
export async function startRelayServer() {
  const { setupConnectionHandler, setupUpgradeHandler } = await import('../server/upgrade');
  // The sessions the handlers join, taken now: after a vi.resetModules() an import hands out a fresh session map.
  const sessions = await import('../collab/sessions');
  const httpServer = createServer((_req, res) => res.writeHead(404).end());
  const wss = new WebSocketServer({ noServer: true });
  httpServer.on('upgrade', setupUpgradeHandler(wss));
  setupConnectionHandler(wss);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address() as AddressInfo;
  return {
    httpServer,
    wss,
    port,
    baseUrl: `ws://127.0.0.1:${port}`,
    /** Ends every socket and closes the server, clearing the session timers of `docs`: none outlives the test file. */
    async close(docs: YjsDocKey[] = []) {
      for (const client of wss.clients) client.terminate();
      await until(() => wss.clients.size === 0);
      // A closed socket leaves its session through its frame queue, which arms the session's cleanup.
      await nextTurn();
      for (const collab of docs.map((doc) => sessions.getCollab(doc))) {
        clearTimeout(collab?.compactTimer);
        clearTimeout(collab?.finishTimer);
        clearInterval(collab?.stampTimer);
      }
      wss.close();
      httpServer.close();
    },
  };
}

/** A client socket on `url`, once open: `received` collects every frame the relay sends it, `closed` its close. */
export async function openSocket(url: string) {
  const ws = new WsWebSocket(url);
  const received: Uint8Array[] = [];
  ws.on('message', (data: Buffer) => received.push(new Uint8Array(data)));
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() })),
  );
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return { ws, received, closed };
}

/** Uncaught exceptions and unhandled rejections in the calling describe block, emptied after each test. */
export function recordCrashes(): unknown[] {
  const crashes: unknown[] = [];
  const record = (err: unknown) => void crashes.push(err);
  beforeAll(() => {
    process.on('uncaughtException', record);
    process.on('unhandledRejection', record);
  });
  afterEach(() => {
    crashes.length = 0;
  });
  afterAll(() => {
    process.off('uncaughtException', record);
    process.off('unhandledRejection', record);
  });
  return crashes;
}

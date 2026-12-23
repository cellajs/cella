// review:reviewed by:flipvanhaaren (2026-12-13, 01f023dd)

import { performance } from 'node:perf_hooks';
import type { Vu } from '@cellajs/cli/bench';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { appConfig } from 'shared';
import { yjsCloseCodes, yjsMessageTypes, yjsRejections, yjsSyncSubtypes, yjsTokenRenewMs } from 'shared/documents/yjs-protocol';
import WebSocket from 'ws';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import type { z } from 'zod';
import type { yjsTokenResponseSchema } from '#/modules/yjs/yjs-schema';
import { benchCookie } from '../bench-user';
import { benchOrgPath } from '../seeds/ids';
import { syncCounters, syncHistograms } from '../sync/client';
import type { BenchProduct } from '../sync/product';

/** The relay's own port: the Vite proxy's `/yjs` path would add a hop to every frame. */
const relayUrl = `ws://localhost:${appConfig.services.yjs.port}`;

export const yjsCounters = [
  ...syncCounters,
  'yjs.keystrokes',
  'yjs.notifications',
  'yjs.materializations',
  'yjs.unsaved_frames',
  'yjs.docs_not_persisted',
  'yjs.docs_diverged',
  'yjs.clients_not_ready',
  'yjs.closes',
  'yjs.close.4001',
  'yjs.connection_errors',
  'yjs.reconnects',
  'yjs.token_renewals',
  'yjs.token_errors',
  'yjs.seed_id_changes',
  'yjs.rejections',
  'yjs.probes_skipped',
] as const;
export const yjsHistograms = [...syncHistograms, 'yjs.peer_latency_ms', 'yjs.saved_latency_ms', 'yjs.notify_delay_ms'] as const;
type YjsVu = Vu<(typeof yjsCounters)[number], (typeof yjsHistograms)[number]>;

export interface TypingRun {
  vu: YjsVu;
  /** The product whose seeded rows are the documents. */
  product: BenchProduct;
  /** Latencies count from `typing` on; notices and row writes only while it lasts. */
  phase: 'setup' | 'typing' | 'settle';
  /** Send time of each typed character, by `clientId:clock`, until the document's viewer receives it. */
  sentAt: Map<string, number>;
  /** Closes by code and failed handshakes by HTTP status. */
  failures: Record<string, number>;
}

export interface YjsClient {
  role: 'typer' | 'viewer';
  docIndex: number;
  doc: Y.Doc;
  provider: WebsocketProvider;
  /** Send times of the Step2 and Update frames the open socket sent that no `Saved` has acknowledged yet. */
  unsaved: number[];
  /** Ends token renewal and closes the socket. */
  stop: () => void;
}

const countFailure = (run: TypingRun, name: string) => {
  run.failures[name] = (run.failures[name] ?? 0) + 1;
};

async function fetchYjsToken({ vu, product }: TypingRun, docIndex: number, userIndex: number): Promise<string> {
  const res = await vu.http.get(`${benchOrgPath}/yjs/token?entityType=${product.type}&entityId=${product.rowId(docIndex)}`, {
    headers: { cookie: benchCookie(userIndex) },
    name: 'GET /yjs/token',
  });
  if (!res.ok) throw new Error(`token for ${product.type} ${docIndex} returned ${res.status}: ${res.text().slice(0, 200)}`);
  return (res.json() as z.output<typeof yjsTokenResponseSchema>).token;
}

/** The sync subtype of a frame y-websocket sends; null for any other message. */
function syncSubtype(data: unknown): number | null {
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data instanceof Uint8Array ? data : null;
  if (!bytes || bytes.length < 2) return null;
  const decoder = decoding.createDecoder(bytes);
  return decoding.readVarUint(decoder) === yjsMessageTypes.Sync ? decoding.readVarUint(decoder) : null;
}

const renewalFrame = (token: string) =>
  encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, yjsMessageTypes.Renewal);
    encoding.writeVarString(encoder, token);
  });

/** What outlives one socket of a client: a reconnect opens the next one on the same ledger. */
interface Ledger {
  unsaved: number[];
  opened: boolean;
}

/** A `ws` socket that stamps every Step2 and Update frame it sends, which the relay responds to with `Saved` in order. */
function ledgerSocket(run: TypingRun, ledger: Ledger) {
  // @types/ws does not declare the WHATWG socket ws implements. ws stays for handshake errors with the HTTP status.
  const Base = WebSocket as unknown as typeof globalThis.WebSocket;
  return class LedgerSocket extends Base {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      if (ledger.opened) run.vu.counter('yjs.reconnects');
      ledger.opened = true;
      ledger.unsaved = [];
    }

    override send(data: Parameters<InstanceType<typeof Base>['send']>[0]) {
      const subtype = syncSubtype(data);
      if (subtype === yjsSyncSubtypes.Step2 || subtype === yjsSyncSubtypes.Update) ledger.unsaved.push(performance.now());
      super.send(data);
    }
  };
}

/** Times each typed character from its keystroke to its arrival at the viewer. */
function timeArrivals(run: TypingRun, doc: Y.Doc, provider: WebsocketProvider): void {
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== provider || run.phase === 'setup') return;
    const now = performance.now();
    const meta = Y.parseUpdateMeta(update);
    for (const [clientId, to] of meta.to) {
      for (let clock = meta.from.get(clientId) ?? 0; clock < to; clock++) {
        const key = `${clientId}:${clock}`;
        const sentAt = run.sentAt.get(key);
        if (sentAt === undefined) continue;
        run.sentAt.delete(key);
        run.vu.histogram('yjs.peer_latency_ms', now - sentAt);
      }
    }
  });
}

/** Opens one person's editor connection to a document: the socket, its token renewals and its counts. */
export async function openYjsClient(run: TypingRun, role: YjsClient['role'], docIndex: number, userIndex: number): Promise<YjsClient> {
  const { vu, product } = run;
  const token = await fetchYjsToken(run, docIndex, userIndex);
  const doc = new Y.Doc();
  // The socket class needs the ledger before the provider exists: the client extends that same object.
  const ledger: Ledger = { unsaved: [], opened: false };
  const provider = new WebsocketProvider(relayUrl, product.rowId(docIndex), doc, {
    connect: false,
    // Node has BroadcastChannel: without this, clients in this process would sync past the relay.
    disableBc: true,
    params: { token },
    maxBackoffTime: 30_000,
    WebSocketPolyfill: ledgerSocket(run, ledger),
  });

  // The newest token the open socket carried: the one in its URL, then each renewal it sent.
  let socketToken = token;
  const renew = () => {
    const next = provider.params.token;
    if (next === socketToken || provider.ws?.readyState !== WebSocket.OPEN) return;
    provider.ws.send(renewalFrame(next));
    socketToken = next;
    vu.counter('yjs.token_renewals');
  };
  // The open socket receives the fresh token in a `Renewal`, and the next socket opens with it.
  const refreshToken = async () => {
    try {
      provider.params.token = await fetchYjsToken(run, docIndex, userIndex);
      renew();
    } catch {
      vu.counter('yjs.token_errors');
    }
  };
  const renewTimer = setInterval(() => void refreshToken(), yjsTokenRenewMs);
  // y-websocket reads the params as it opens a socket: a token issued while it connected goes out on open.
  provider.on('status', ({ status }) => {
    if (status === 'connecting') socketToken = provider.params.token;
    else if (status === 'connected') renew();
  });

  let seedId: string | null = null;
  provider.messageHandlers[yjsMessageTypes.SeedId] = (_encoder, decoder) => {
    const next = decoding.readVarString(decoder);
    if (seedId !== null && seedId !== next) vu.counter('yjs.seed_id_changes');
    seedId = next;
  };
  // Sent after each handshake and on a change: `None` is no rejection.
  provider.messageHandlers[yjsMessageTypes.Rejection] = (_encoder, decoder) => {
    if (decoding.readVarUint(decoder) !== yjsRejections.None) vu.counter('yjs.rejections');
  };
  provider.messageHandlers[yjsMessageTypes.Saved] = () => {
    const sentAt = ledger.unsaved.shift();
    if (sentAt !== undefined && run.phase !== 'setup') vu.histogram('yjs.saved_latency_ms', performance.now() - sentAt);
  };
  provider.on('connection-close', (event) => {
    if (!event) return;
    vu.counter('yjs.closes');
    if (event.code === yjsCloseCodes.TokenInvalid) vu.counter('yjs.close.4001');
    countFailure(run, `close ${event.code}`);
  });
  provider.on('connection-error', (event) => {
    vu.counter('yjs.connection_errors');
    const status = /\b(\d{3})\b/.exec('message' in event ? String(event.message) : '')?.[1];
    countFailure(run, `handshake ${status ?? 'failed'}`);
  });
  if (role === 'viewer') timeArrivals(run, doc, provider);

  provider.connect();
  return Object.assign(ledger, {
    role,
    docIndex,
    doc,
    provider,
    stop: () => {
      clearInterval(renewTimer);
      provider.destroy();
      doc.destroy();
    },
  });
}

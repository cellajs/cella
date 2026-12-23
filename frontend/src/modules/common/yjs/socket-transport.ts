// review:unreviewed

import { hashKey, onlineManager, type QueryState } from '@tanstack/react-query';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { appConfig, type YjsDocKey } from 'shared';
import { type YjsRejection, yjsCloseCodes, yjsMessageTypes, yjsRejections, yjsSyncSubtypes, yjsTokenRenewMs } from 'shared/documents/yjs-protocol';
import type { Awareness } from 'y-protocols/awareness';
import { WebsocketProvider } from 'y-websocket';
import { HttpLink, type HttpLinkPort } from '~/modules/common/yjs/http-transport';
import { type ServerEndReason, usableToken, yjsTokenKeys, yjsTokenQueryOptions, yjsTokenRejection } from '~/modules/common/yjs/query';
import type { StoreProof } from '~/modules/common/yjs/store-writer';
import { queryClient } from '~/query/query-client';

const maxBackoffMs = 30_000;
// Consecutive distinct rejected tokens without a sync before stopping permanently.
const maxTokenFailures = 5;
// Check twice per renewal window since cached token age varies.
const tokenCheckMs = yjsTokenRenewMs / 2;

// Terminal WebSocket close codes (1009 = frame too large).
const finalCloses: ReadonlyMap<number, ServerEndReason> = new Map<number, ServerEndReason>([
  [yjsCloseCodes.EntityDeleted, 'deleted'],
  [yjsCloseCodes.BadRequest, 'rejected'],
  [1009, 'rejected'],
]);

const rejectionOfCode: ReadonlyMap<number, YjsRejection> = new Map<number, YjsRejection>([
  [yjsRejections.TooLarge, 'too-large'],
  [yjsRejections.TooDeep, 'too-deep'],
]);

// Per-socket confirmation counters; reset on every reconnect.
interface SocketLedger {
  /** Step2 and Update frames sent on this socket. */
  sent: number;
  /** `Saved` frames received on this socket. */
  saved: number;
  /** `sent` count at which the handshake Step2 went out; 0 until sent. */
  handshakeAt: number;
  /** True after a matching `SeedId` frame arrives; earlier sync frames are dropped. */
  seedIdSeen: boolean;
  /** True once the handshake Step2 is confirmed saved. */
  handshakeProven: boolean;
}

const freshLedger = (): SocketLedger => ({ sent: 0, saved: 0, handshakeAt: 0, seedIdSeen: false, handshakeProven: false });

const renewalFrame = (token: string) =>
  encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, yjsMessageTypes.Renewal);
    encoding.writeVarString(encoder, token);
  });

function syncSubtype(data: unknown): number | null {
  if (!(data instanceof Uint8Array) || data.length < 2) return null;
  const decoder = decoding.createDecoder(data);
  if (decoding.readVarUint(decoder) !== yjsMessageTypes.Sync) return null;
  return decoding.readVarUint(decoder);
}

// WebSocket subclass that resets `ledger` per connection attempt and counts sent Step2/Update frames.
const ledgerSocket = (ledger: SocketLedger, onHandshakeSent: () => void): typeof WebSocket =>
  class LedgerSocket extends WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      Object.assign(ledger, freshLedger());
    }

    override send(data: Parameters<WebSocket['send']>[0]) {
      super.send(data);
      const subtype = syncSubtype(data);
      // Relay replies to each Step2 and Update with a `Saved` frame.
      if (subtype !== yjsSyncSubtypes.Step2 && subtype !== yjsSyncSubtypes.Update) return;
      ledger.sent++;
      if (subtype === yjsSyncSubtypes.Step2 && ledger.handshakeAt === 0) {
        ledger.handshakeAt = ledger.sent;
        onHandshakeSent();
      }
    }
  };

const tokenOf = (state: QueryState<string> | undefined) => usableToken(state?.data, state?.error);

export const heldToken = ({ entityType, entityId }: Pick<YjsDocKey, 'entityType' | 'entityId'>) =>
  tokenOf(queryClient.getQueryState<string>(yjsTokenKeys.entity(entityType, entityId)));

/** Connection callbacks extending `HttpLinkPort` for the relay WebSocket transport. */
export interface SocketPort extends HttpLinkPort {
  awareness: Awareness;
  ended: () => boolean;
  connect: () => void;
  /** Called when opening a socket to arm the HTTP fallback deadline. */
  onConnecting: () => void;
  onSync: (synced: boolean) => void;
  onRejection: (rejection: YjsRejection | 'other' | null) => void;
  /** Called after `maxTokenFailures` consecutive token rejections. */
  onExpired: () => void;
}

export interface SocketBinding {
  provider: WebsocketProvider;
  link: HttpLink;
  /** True once the relay confirms every sent edit on the open socket. */
  clean: () => boolean;
  /** Unsubscribes token updates and clears the renewal timer. */
  release: () => void;
}

/** Binds a document to the relay WebSocket provider and HTTP fallback without connecting immediately. */
export function bindSocket(port: SocketPort): SocketBinding {
  const { docRef, yDoc, awareness } = port;
  const tokenQueryKey = yjsTokenKeys.entity(docRef.entityType, docRef.entityId);
  const tokenQueryHash = hashKey(tokenQueryKey);
  const ledger = freshLedger();
  let handshake: StoreProof | null = null;

  const provider = new WebsocketProvider(appConfig.yjsUrl, docRef.entityId, yDoc, {
    params: { token: heldToken(docRef) ?? '' },
    awareness,
    // Disabled because y-websocket BroadcastChannel omits `seedId` and would merge mismatched histories.
    disableBc: true,
    connect: false,
    maxBackoffTime: maxBackoffMs,
    WebSocketPolyfill: ledgerSocket(ledger, () => {
      handshake = port.handshakeProof();
    }),
  });
  // y-websocket keeps reconnecting during HTTP fallback and resumes on sync.
  const link = new HttpLink(port);

  // Latest token sent on the currently open WebSocket.
  let socketToken = provider.params.token;
  const renew = (next: string) => {
    if (next === socketToken || provider.ws?.readyState !== WebSocket.OPEN) return;
    provider.ws.send(renewalFrame(next));
    socketToken = next;
  };
  // y-websocket captures params before 'connecting'; send any newer token on 'connected'.
  provider.on('status', ({ status }) => {
    if (status === 'connecting') {
      socketToken = provider.params.token;
      port.onConnecting();
    } else if (status === 'connected') renew(provider.params.token);
  });

  // Cache removals happen on sign-out and are handled by the user subscription.
  const unsubscribeToken = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.query.queryHash !== tokenQueryHash) return;
    const state: QueryState<string> = event.query.state;
    const next = tokenOf(state);
    if (next) {
      const held = provider.params.token;
      provider.params.token = next;
      if (next === held) return;
      renew(next);
      // Reconnect a provider waiting on a token after offline start or rejection.
      if (!provider.shouldConnect) port.connect();
      return;
    }
    const rejection = yjsTokenRejection(state.error);
    if (rejection) port.onEnd(rejection);
  });

  // Keep renewing unobserved connections; editor refetches share the cached token.
  const renewTimer = setInterval(() => {
    if (provider.params.token && onlineManager.isOnline()) queryClient.query(yjsTokenQueryOptions(docRef)).catch(() => {});
  }, tokenCheckMs);

  // Clear on sync (not open) because invalid-token closes happen after the handshake.
  const rejectedTokens = new Set<string>();
  provider.on('sync', (synced: boolean) => {
    if (synced) rejectedTokens.clear();
    port.onSync(synced);
  });

  provider.on('connection-close', (event: CloseEvent | null) => {
    // Local closes carry no event; transient closes reconnect with backoff.
    if (!event || port.ended()) return;

    // Pause reconnect until a fresh token arrives if the current token was rejected.
    if (event.code === yjsCloseCodes.TokenInvalid) {
      rejectedTokens.add(socketToken);
      if (rejectedTokens.size >= maxTokenFailures) {
        console.warn(`[yjs] Circuit breaker: ${rejectedTokens.size} tokens rejected in a row for ${docRef.entityId}`);
        return port.onExpired();
      }
      if (provider.params.token !== socketToken) return;
      provider.shouldConnect = false;
      void queryClient.invalidateQueries({ queryKey: tokenQueryKey, refetchType: 'none' });
      queryClient.query(yjsTokenQueryOptions(docRef)).catch(() => {});
      return;
    }

    const reason = finalCloses.get(event.code);
    if (reason) port.onEnd(reason);
  });

  // Reseed replaces the document before y-websocket merges or uploads stale state.
  provider.messageHandlers[yjsMessageTypes.SeedId] = (_encoder, decoder) => {
    if (!port.adoptSeedId(decoding.readVarString(decoder))) return port.onEnd('replaced');
    ledger.seedIdSeen = true;
  };

  // Drop sync frames arriving before `SeedId`; the subsequent Step2 includes them.
  const readSync = provider.messageHandlers[yjsMessageTypes.Sync];
  provider.messageHandlers[yjsMessageTypes.Sync] = (...args) => {
    if (ledger.seedIdSeen) readSync(...args);
  };

  // Matches sent Step2 and Update frames in order.
  provider.messageHandlers[yjsMessageTypes.Saved] = () => {
    ledger.saved++;
    if (ledger.handshakeAt > 0 && ledger.saved >= ledger.handshakeAt && !ledger.handshakeProven) {
      ledger.handshakeProven = true;
      if (handshake) port.prove(handshake);
      handshake = null;
    }
    port.onChange();
  };

  // Drop broadcasts arriving before `SeedId`.
  provider.messageHandlers[yjsMessageTypes.Rejection] = (_encoder, decoder) => {
    if (!ledger.seedIdSeen) return;
    const code = decoding.readVarUint(decoder);
    port.onRejection(code === yjsRejections.None ? null : (rejectionOfCode.get(code) ?? 'other'));
  };

  return {
    provider,
    link,
    clean: () => provider.wsconnected && provider.ws?.readyState === WebSocket.OPEN && ledger.handshakeAt !== 0 && ledger.saved === ledger.sent,
    release: () => {
      unsubscribeToken();
      clearInterval(renewTimer);
    },
  };
}

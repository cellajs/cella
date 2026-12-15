// review:unreviewed

import { hashKey, onlineManager, type QueryState } from '@tanstack/react-query';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { appConfig, type YjsDocRef } from 'shared';
import { type YjsRefusal, yjsCloseCodes, yjsMessageTypes, yjsRefusals, yjsSyncSubtypes, yjsTokenRenewMs } from 'shared/documents/yjs-protocol';
import type { Awareness } from 'y-protocols/awareness';
import { WebsocketProvider } from 'y-websocket';
import { HttpLink, type HttpLinkPort } from '~/modules/common/yjs/http-transport';
import { type FinalAnswer, usableToken, yjsTokenKeys, yjsTokenQueryOptions, yjsTokenRefusal } from '~/modules/common/yjs/query';
import type { StoreProof } from '~/modules/common/yjs/store-writer';
import { queryClient } from '~/query/query-client';

const maxBackoffMs = 30_000;
/** Distinct tokens the relay refused, with no synced connection between them, before the connection stops for good. */
const maxTokenFailures = 5;
/** Twice per renewal interval: the cached token's age depends on who fetched it last. */
const tokenCheckMs = yjsTokenRenewMs / 2;

/** Closes no reconnect can fix; 1009 is a frame too big for the relay, which a reconnect would send again. */
const finalCloses: ReadonlyMap<number, FinalAnswer> = new Map<number, FinalAnswer>([
  [yjsCloseCodes.EntityDeleted, 'deleted'],
  [yjsCloseCodes.AccessDenied, 'denied'],
  [yjsCloseCodes.BadRequest, 'refused'],
  [1009, 'refused'],
]);

const refusalOfCode: ReadonlyMap<number, YjsRefusal> = new Map<number, YjsRefusal>([
  [yjsRefusals.TooLarge, 'too-large'],
  [yjsRefusals.TooDeep, 'too-deep'],
]);

/**
 * Once the handshake Step2 is saved and the counts match, the relay holds every edit of the document.
 * A new socket starts afresh: the next handshake's Step2 carries what the last socket left unconfirmed.
 */
interface SocketLedger {
  /** Step2 and Update frames sent on the socket. */
  sent: number;
  /** `Saved` frames received on the socket. */
  saved: number;
  /** The `sent` count that includes the handshake's Step2; 0 until it went out. */
  handshakeAt: number;
  /** The socket's `Generation` frame arrived and matched; sync frames before it are dropped. */
  generationSeen: boolean;
  /** The relay saved the handshake's Step2: it holds every edit the document held when the Step2 went out. */
  handshakeProven: boolean;
}

const freshLedger = (): SocketLedger => ({ sent: 0, saved: 0, handshakeAt: 0, generationSeen: false, handshakeProven: false });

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

/** y-websocket creates one socket per connection attempt: each restarts the ledger. */
const ledgerSocket = (ledger: SocketLedger, onHandshakeSent: () => void): typeof WebSocket =>
  class LedgerSocket extends WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      Object.assign(ledger, freshLedger());
    }

    override send(data: Parameters<WebSocket['send']>[0]) {
      super.send(data);
      const subtype = syncSubtype(data);
      // The relay answers each Step2 and Update with `Saved`.
      if (subtype !== yjsSyncSubtypes.Step2 && subtype !== yjsSyncSubtypes.Update) return;
      ledger.sent++;
      if (subtype === yjsSyncSubtypes.Step2 && ledger.handshakeAt === 0) {
        ledger.handshakeAt = ledger.sent;
        // Runs as the handshake's Step2 goes out, before the relay can answer it.
        onHandshakeSent();
      }
    }
  };

/** Null before a token arrived, and once the token route refused. */
const tokenOf = (state: QueryState<string> | undefined) => usableToken(state?.data, state?.error);

export const heldToken = ({ entityType, entityId }: Pick<YjsDocRef, 'entityType' | 'entityId'>) =>
  tokenOf(queryClient.getQueryState<string>(yjsTokenKeys.entity(entityType, entityId)));

/** What the socket binding reads of a connection and reports to it, beside what its HTTP link does. */
export interface SocketPort extends HttpLinkPort {
  awareness: Awareness;
  /** The connection ended: closes change nothing. */
  ended: () => boolean;
  /** A token arrived for a provider that waits for one. */
  connect: () => void;
  /** The socket started opening: the connection arms its switch to HTTP. */
  onConnecting: () => void;
  onSync: (synced: boolean) => void;
  onRefusal: (refusal: YjsRefusal | 'other' | null) => void;
  /** The relay refused `maxTokenFailures` tokens in a row. */
  onExpired: () => void;
}

export interface SocketBinding {
  provider: WebsocketProvider;
  link: HttpLink;
  /** True once the relay holds every edit of the document. */
  clean: () => boolean;
  /** Ends the token watch and the renewal timer. */
  release: () => void;
}

/**
 * Binds one document to the relay: the provider, its ledger socket, the HTTP link, one listener per provider event.
 * Nothing connects yet: without a token the provider waits for one, and a stored document is editable meanwhile.
 */
export function bindSocket(port: SocketPort): SocketBinding {
  const { docRef, yDoc, awareness } = port;
  const tokenQueryKey = yjsTokenKeys.entity(docRef.entityType, docRef.entityId);
  const tokenQueryHash = hashKey(tokenQueryKey);
  const ledger = freshLedger();
  let handshake: StoreProof | null = null;

  const provider = new WebsocketProvider(appConfig.yjsUrl, docRef.entityId, yDoc, {
    params: { token: heldToken(docRef) ?? '' },
    awareness,
    // y-websocket's tab channel lacks the generation: tabs on two generations would merge two histories.
    disableBc: true,
    connect: false,
    maxBackoffTime: maxBackoffMs,
    WebSocketPolyfill: ledgerSocket(ledger, () => {
      handshake = port.handshakeProof();
    }),
  });
  // y-websocket keeps reconnecting under HTTP, and its first sync hands the document back.
  const link = new HttpLink(port);

  // `provider.params.token` is the one held token; this is the newest one the open socket carried.
  let socketToken = provider.params.token;
  // The open socket takes a fresher token, or the relay closes it at the expiry of the one it holds.
  const renew = (next: string) => {
    if (next === socketToken || provider.ws?.readyState !== WebSocket.OPEN) return;
    provider.ws.send(renewalFrame(next));
    socketToken = next;
  };
  // y-websocket reads the params as it opens a socket, before 'connecting'; a newer token goes out on open.
  provider.on('status', ({ status }) => {
    if (status === 'connecting') {
      socketToken = provider.params.token;
      port.onConnecting();
    } else if (status === 'connected') renew(provider.params.token);
  });

  // A removal is the cache's clear at sign-out, which the connection's user watch handles.
  const unsubscribeToken = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.query.queryHash !== tokenQueryHash) return;
    const state: QueryState<string> = event.query.state;
    const next = tokenOf(state);
    if (next) {
      const held = provider.params.token;
      provider.params.token = next;
      if (next === held) return;
      renew(next);
      // A provider waiting for a token connects: opened without one, or after the relay refused the last token.
      if (!provider.shouldConnect) port.connect();
      return;
    }
    // A refused token cannot come back: the connection ends, also one opened offline that never held a token.
    const refusal = yjsTokenRefusal(state.error);
    if (refusal) port.onEnd(refusal);
  });

  // Renewed while a token is held, even unobserved; an editor's refetch gets the same cached answer.
  const renewTimer = setInterval(() => {
    if (provider.params.token && onlineManager.isOnline()) queryClient.query(yjsTokenQueryOptions(docRef)).catch(() => {});
  }, tokenCheckMs);

  // Cleared on sync, not on open: the relay closes on an unusable token only after the handshake.
  const refusedTokens = new Set<string>();
  provider.on('sync', (synced: boolean) => {
    if (synced) refusedTokens.clear();
    port.onSync(synced);
  });

  provider.on('connection-close', (event: CloseEvent | null) => {
    // A local close carries no event; it and every transient close reconnect with backoff.
    if (!event || port.ended()) return;

    // y-websocket reconnects with a newer held token; without one, the provider waits for the token watch.
    if (event.code === yjsCloseCodes.TokenInvalid) {
      refusedTokens.add(socketToken);
      if (refusedTokens.size >= maxTokenFailures) {
        console.warn(`[yjs] Circuit breaker: ${refusedTokens.size} tokens refused in a row for ${docRef.entityId}`);
        return port.onExpired();
      }
      if (provider.params.token !== socketToken) return;
      provider.shouldConnect = false;
      // Fetched by the connection, observed or not; the token watch takes its answer, a refusal included.
      void queryClient.invalidateQueries({ queryKey: tokenQueryKey, refetchType: 'none' });
      queryClient.query(yjsTokenQueryOptions(docRef)).catch(() => {});
      return;
    }

    const reason = finalCloses.get(event.code);
    if (reason) port.onEnd(reason);
  });

  // Another generation is a reseed: this document is replaced before y-websocket merges or uploads any of it.
  provider.messageHandlers[yjsMessageTypes.Generation] = (_encoder, decoder) => {
    if (!port.adoptGeneration(decoding.readVarString(decoder))) return port.onEnd('replaced');
    ledger.generationSeen = true;
  };

  // Peers' updates can arrive before `Generation` and are dropped: the handshake Step2 that follows carries them.
  const readSync = provider.messageHandlers[yjsMessageTypes.Sync];
  provider.messageHandlers[yjsMessageTypes.Sync] = (...args) => {
    if (ledger.generationSeen) readSync(...args);
  };

  // One per Step2 or Update this socket sent, in order.
  provider.messageHandlers[yjsMessageTypes.Saved] = () => {
    ledger.saved++;
    if (ledger.handshakeAt > 0 && ledger.saved >= ledger.handshakeAt && !ledger.handshakeProven) {
      ledger.handshakeProven = true;
      if (handshake) port.prove(handshake);
      handshake = null;
    }
    port.onChange();
  };

  // Dropped before the socket's `Generation`, like sync frames: a broadcast can arrive ahead of it.
  provider.messageHandlers[yjsMessageTypes.Refusal] = (_encoder, decoder) => {
    if (!ledger.generationSeen) return;
    const code = decoding.readVarUint(decoder);
    port.onRefusal(code === yjsRefusals.None ? null : (refusalOfCode.get(code) ?? 'other'));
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

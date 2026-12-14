// review:unreviewed

import { hashKey, onlineManager, type QueryState } from '@tanstack/react-query';
import i18n from 'i18next';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { appConfig, type YjsDocRef } from 'shared';
import {
  type YjsRefusal,
  type YjsUploadsClaim,
  yjsCloseCodes,
  yjsFragmentName,
  yjsMaxClaimedBlocks,
  yjsMessageTypes,
  yjsRefusals,
  yjsSyncSubtypes,
  yjsTokenRenewMs,
  yjsUploadsField,
} from 'shared/documents/yjs-protocol';
import { buildYjsSeed, descriptionOf, rebaseSeedEdits, type YjsSeed } from 'shared/documents/yjs-seed';
import { Awareness } from 'y-protocols/awareness';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { create } from 'zustand';
import { warnBeforeUnload } from '~/hooks/use-before-unload';
import { useLatestRef } from '~/hooks/use-latest-ref';
import type { TKey } from '~/lib/i18n-locales';
import { patchCollaborativeDescription } from '~/modules/common/description/description-updater';
import { toaster } from '~/modules/common/toaster/toaster';
import { yjsTokenKeys, yjsTokenQueryOptions, yjsTokenRefusal } from '~/modules/common/yjs/query';
import { forgetParked, parkUnsaveable, showUnsaveableNotice } from '~/modules/common/yjs/unsaveable-notices';
import { firstLineOf, yDocLabel } from '~/modules/common/yjs/ydoc-label';
import { createHttpLink, type HttpLink, wsSyncDeadlineMs } from '~/modules/common/yjs/yjs-http';
import {
  type AppliedRows,
  createYDocWriter,
  type LoadedYDoc,
  loadYDoc,
  parkStoredYDoc,
  type StoreProof,
  storageOrigin,
  storeLoadTimeoutMs,
  type YDocWriter,
} from '~/modules/common/yjs/yjs-store';
import { onTabMessage, postTabMessage, type TabMessage, yDocKeyString } from '~/modules/common/yjs/yjs-tab-channel';
import { userStore } from '~/modules/user/user-store';
import { getLocalUserDb, type UnsaveableReason, type UnsaveableYDocRecord, type YDocKey, type YDocRecord } from '~/query/local-user-db';
import { queryClient } from '~/query/query-client';
import { createRowsOf } from '~/query/writes/mutation-variables';
import { blockIdleTakeover } from '~/utils/idle-takeover';
import { toWsUrl } from '~/utils/ws-url';

const gracePeriodMs = 30_000;
// How long an ending upload waits for a rebuilt document to sync before its file counts as lost
const editableWaitMs = 30_000;
// A peer that joined or reconnected ignores a presence state at a clock it already holds: the claim repeats this often
const claimRenewMs = 2_000;
const maxBackoffMs = 30_000;
/** Distinct tokens the relay refused, with no synced connection between them, before the connection stops for good. */
const maxTokenFailures = 5;
/** Twice per renewal interval: the cached token's age depends on who fetched it last. */
const tokenCheckMs = yjsTokenRenewMs / 2;

/** Why a connection ends for good; a reseed (`replaced`) rebuilds the connection. */
type EndReason = Exclude<UnsaveableReason, 'replaced'>;

/** Lost edit rights (`denied`), a refused document or update (`refused`), or repeatedly refused tokens (`expired`). */
type YjsStopReason = 'denied' | 'refused' | 'expired';

const stopMessages: Record<YjsStopReason, TKey> = {
  denied: 'error:no_permission_to_edit.text',
  refused: 'error:sync_failed.text',
  expired: 'error:sync_token_expired.text',
};

/** Closes no reconnect can fix; 1009 is a frame too big for the relay, which a reconnect would send again. */
const finalCloses: ReadonlyMap<number, EndReason> = new Map<number, EndReason>([
  [yjsCloseCodes.EntityDeleted, 'deleted'],
  [yjsCloseCodes.AccessDenied, 'denied'],
  [yjsCloseCodes.BadRequest, 'refused'],
  [1009, 'refused'],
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
  /** The relay saved the handshake's Step2, so it holds every edit the document held when the Step2 went out. */
  handshakeProven: boolean;
  /** Re-evaluates the connection once the ledger changed; bound with the provider. */
  onChange: () => void;
  /** Runs as the handshake's Step2 goes out, before the relay can answer it. */
  onHandshakeSent: () => void;
}

const freshLedger: Omit<SocketLedger, 'onChange' | 'onHandshakeSent'> = {
  sent: 0,
  saved: 0,
  handshakeAt: 0,
  generationSeen: false,
  handshakeProven: false,
};

/** The transport syncing a connection's document: the relay's socket, the API's HTTP routes, or none yet. */
type YjsTransport = 'none' | 'ws' | 'http';

const refusalOfCode: ReadonlyMap<number, YjsRefusal> = new Map<number, YjsRefusal>([
  [yjsRefusals.TooLarge, 'too-large'],
  [yjsRefusals.TooDeep, 'too-deep'],
]);

/** One entity's collaborative document and everything that syncs, stores and shows it. */
export interface YjsConnection {
  scope: YjsDocRef;
  yDoc: Y.Doc;
  /** Cursors and presence; it lives as long as the document, over either transport. */
  awareness: Awareness;
  provider: WebsocketProvider;
  fragment: Y.XmlFragment;
  ledger: SocketLedger;
  /** What carries the document's edits now; `isClean` asks that transport. */
  transport: YjsTransport;
  /** True once any stored document was applied or its load timed out: the provider connects only then. */
  loaded: boolean;
  /** True once the editor may mount: synced over either transport, loaded from storage, or seeded offline. */
  ready: boolean;
  /** True once the document is kept in the per-user database: opened for editing. */
  stored: boolean;
  /** Writes the document's updates to the per-user database; null while it is not stored, or without a database. */
  writer: YDocWriter | null;
  /** Carries the document while the relay is out of reach; null until `bindProvider` runs. */
  http: HttpLink | null;
  /** The stored update rows the document holds, which a saved handshake proves the server holds too. */
  applied: AppliedRows;
  /** On expiry with the socket unsynced, HTTP takes over if the API answers. */
  wsDeadline?: ReturnType<typeof setTimeout>;
  refCount: number;
  /** True once the connection ended for good; it outlives its last editor only while it holds unsaved edits. */
  stopped: boolean;
  /** Set from the stored record, the offline seed or the first announcement; a different one later is a reseed. */
  generation: string | null;
  /**
   * The cached description the document is seeded from while offline with no stored copy; undefined never seeds.
   * `online` seeds while the browser is online too: the host stopped waiting for a token the API never answered.
   */
  offlineSeed?: { description: string | null; online?: boolean };
  /** The description the offline seed was built from; a rebase carries the document's edits since that seed. */
  seedBase?: YDocRecord['seed'];
  /** Unsynced edits of a rebuilt seeded document, which go into the fresh document as blocks once it synced. */
  pendingRebase?: PendingRebase;
  /** True after a rebuild parked edits the caches show: the fresh document's description replaces them once synced. */
  restoreDescription?: boolean;
  /** True while the server lacks a local edit: the connection outlives its grace period, and an end parks the edits. */
  unsynced: boolean;
  /** Blocks this tab's uploads write their files into on completion; presence claims them, also after a rebuild. */
  uploading: Set<string>;
  claimTimer?: ReturnType<typeof setInterval>;
  graceTimer?: ReturnType<typeof setTimeout>;
  renewTimer?: ReturnType<typeof setInterval>;
  unsubscribeOnline?: () => void;
  unsubscribeToken?: () => void;
  /** Ends the signed-in user's watch, which a stop keeps: a sign-out destroys a stopped connection that kept edits. */
  unsubscribeUser?: () => void;
}

/** The edits of a seeded document a rebuild replaced, parked with no notice until the rebase answers. */
interface PendingRebase {
  base: string | null;
  state: Uint8Array;
  parked: Promise<UnsaveableYDocRecord | null>;
}

/** Each entity's connection, by its id; changed outside React render only. */
const connections = new Map<string, YjsConnection>();

interface SessionSync {
  /** True once the editor may mount; false again while a reseeded document syncs afresh. */
  ready: boolean;
  /** `none` before the first sync and while offline. */
  transport: YjsTransport;
  /** True once the session ended for good: the editor must go read-only. */
  stopped: boolean;
  /** Why it stopped, when a final answer said so. */
  stopReason: YjsStopReason | null;
  /** How often a reseed rebuilt the document; the editor remounts on each new fragment. */
  rebuilds: number;
  /** True while the document holds local edits the server has not saved. */
  unsynced: boolean;
  /** True once the entity was deleted: the connection stopped with it, and the edits its document held were parked. */
  deleted: boolean;
  /** True once storing the document failed for good: its edits live only in this tab until saved. */
  storageFailed: boolean;
  /**
   * Set while the relay reports the entity refuses the document as it stands, its edits kept in the relay's log.
   * It stays across a switch to HTTP, which cannot tell.
   */
  refusal: YjsRefusal | 'other' | null;
  /** True while the relay's socket is synced: presence reaches this tab only then. */
  presenceLive: boolean;
}

const initialSession: SessionSync = {
  ready: false,
  transport: 'none',
  stopped: false,
  stopReason: null,
  rebuilds: 0,
  unsynced: false,
  deleted: false,
  storageFailed: false,
  refusal: null,
  presenceLive: false,
};

/** Each connection's session, by its entity id. */
const useYjsSyncStore = create<{ sessions: Record<string, SessionSync> }>(() => ({ sessions: {} }));

const sessionOf = (conn: YjsConnection) => useYjsSyncStore.getState().sessions[conn.scope.entityId] ?? initialSession;

function patchSession(conn: YjsConnection, patch: Partial<SessionSync>) {
  const { entityId } = conn.scope;
  // A destroyed connection's writer still reports its last flush, which must not reach the document's next session.
  if (connections.get(entityId) !== conn) return;
  useYjsSyncStore.setState(({ sessions }) => ({ sessions: { ...sessions, [entityId]: { ...(sessions[entityId] ?? initialSession), ...patch } } }));
}

let unloadGuarded = false;
let unblockTakeover = () => {};

/** True while unsaved edits live only in this tab; stored edits survive the tab and resume at the next load. */
const holdsUnstoredEdits = (conn: YjsConnection) => conn.unsynced && (!conn.writer || conn.writer.failed || conn.writer.pending);

function guardUnload() {
  const needed = [...connections.values()].some(holdsUnstoredEdits);
  if (needed === unloadGuarded) return;
  unloadGuarded = needed;
  if (needed) {
    window.addEventListener('beforeunload', warnBeforeUnload);
    unblockTakeover = blockIdleTakeover();
  } else {
    window.removeEventListener('beforeunload', warnBeforeUnload);
    unblockTakeover();
  }
}

function setUnsynced(conn: YjsConnection, unsynced: boolean) {
  if (conn.unsynced === unsynced) return;
  conn.unsynced = unsynced;
  patchSession(conn, { unsynced });
  guardUnload();
}

function setReady(conn: YjsConnection) {
  if (conn.ready) return;
  conn.ready = true;
  patchSession(conn, { ready: true });
  if (conn.pendingRebase) rebase(conn, conn.pendingRebase);
  if (!conn.restoreDescription) return;
  conn.restoreDescription = false;
  restoreDescription(conn);
  reapConnection(conn);
}

function setTransport(conn: YjsConnection, transport: YjsTransport) {
  if (conn.transport === transport) return;
  conn.transport = transport;
  patchSession(conn, { transport });
}

/** Offline or stopped, no transport carries an edit; back online, the provider's next attempt rearms the deadline. */
function pauseTransports(conn: YjsConnection) {
  clearTimeout(conn.wsDeadline);
  conn.wsDeadline = undefined;
  conn.http?.leave();
  setTransport(conn, 'none');
}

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
const ledgerSocket = (ledger: SocketLedger): typeof WebSocket =>
  class LedgerSocket extends WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      Object.assign(ledger, freshLedger);
    }

    override send(data: Parameters<WebSocket['send']>[0]) {
      super.send(data);
      const subtype = syncSubtype(data);
      // The relay answers each Step2 and Update with `Saved`.
      if (subtype !== yjsSyncSubtypes.Step2 && subtype !== yjsSyncSubtypes.Update) return;
      ledger.sent++;
      if (subtype === yjsSyncSubtypes.Step2 && ledger.handshakeAt === 0) {
        ledger.handshakeAt = ledger.sent;
        ledger.onHandshakeSent();
      }
    }
  };

/** True once the relay holds every edit of the document. */
function isSocketClean(provider: WebsocketProvider, ledger: SocketLedger) {
  if (!provider.wsconnected || provider.ws?.readyState !== WebSocket.OPEN || ledger.handshakeAt === 0) return false;
  return ledger.saved === ledger.sent;
}

/** True once the current transport proves the server holds every edit. */
function isClean(conn: YjsConnection) {
  if (conn.transport === 'http') return conn.http?.clean ?? false;
  return isSocketClean(conn.provider, conn.ledger);
}

/** What a handshake proves once the server holds it: every stored row the document holds now. */
export const handshakeProof = (conn: YjsConnection): StoreProof => ({
  kind: 'handshake',
  applied: { upTo: conn.applied.upTo, ids: new Set(conn.applied.ids) },
});

/** Where an update with the provider as origin came from: the relay, unless `applyRemoteUpdate` says otherwise. */
type RemoteSource = { kind: 'relay' } | { kind: 'http' } | { kind: 'tab'; rowId: number | null };

const relaySource: RemoteSource = { kind: 'relay' };
let remoteSource: RemoteSource = relaySource;

/** The provider as origin stops y-websocket sending the update on; Yjs runs the `update` listener inside the apply. */
export function applyRemoteUpdate(conn: YjsConnection, update: Uint8Array, source: Exclude<RemoteSource, { kind: 'relay' }>) {
  remoteSource = source;
  try {
    Y.applyUpdate(conn.yDoc, update, conn.provider);
  } finally {
    remoteSource = relaySource;
  }
}

/** Ends a connection for good and turns the editor read-only; nothing typed after the stop is lost. */
function stopConnection(conn: YjsConnection, reason: YjsStopReason | null, toast = true) {
  if (conn.stopped) return;
  conn.stopped = true;
  conn.unsubscribeOnline?.();
  conn.unsubscribeToken?.();
  clearInterval(conn.renewTimer);
  conn.provider.disconnect();
  pauseTransports(conn);
  patchSession(conn, { stopped: true, stopReason: reason });
  if (reason && toast) toaster.warning(i18n.t(stopMessages[reason]));
}

/** Ends a connection whose edits nothing can save: they are parked, and a notice offering them replaces the toast. */
function endUnsaveable(conn: YjsConnection, reason: EndReason) {
  const { unsynced } = conn;
  void parkUnsaveable(conn, conn.scope, reason);
  setUnsynced(conn, false);
  if (reason === 'deleted') patchSession(conn, { deleted: true });
  stopConnection(conn, reason === 'deleted' ? null : reason, !unsynced);
  reapConnection(conn);
}

/** Handles the HTTP routes' final answer as the relay's matching close. */
function endOverHttp(conn: YjsConnection, reason: UnsaveableReason) {
  if (reason === 'replaced') return rebuildConnection(conn);
  endUnsaveable(conn, reason);
}

/** What a connection holds per document: a rebuild replaces all of it. */
type DocParts = Pick<
  YjsConnection,
  'yDoc' | 'awareness' | 'provider' | 'fragment' | 'ledger' | 'transport' | 'loaded' | 'ready' | 'stored' | 'writer' | 'http' | 'applied'
>;

/** Null before a token arrived, and once the token route refused, even with an older token still cached. */
const tokenOf = (state: QueryState<string> | undefined) => (!state || yjsTokenRefusal(state.error) ? null : (state.data ?? null));

const heldToken = ({ entityType, entityId }: YDocKey) => tokenOf(queryClient.getQueryState<string>(yjsTokenKeys.entity(entityType, entityId)));

/** Without a token the provider waits for one; a stored document is editable meanwhile. */
function openDoc({ entityType, entityId }: YjsDocRef): DocParts {
  const serverUrl = toWsUrl(appConfig.yjsUrl);
  const token = heldToken({ entityType, entityId }) ?? '';

  const yDoc = new Y.Doc();
  const awareness = new Awareness(yDoc);
  const ledger: SocketLedger = { ...freshLedger, onChange: () => {}, onHandshakeSent: () => {} };
  const provider = new WebsocketProvider(serverUrl, entityId, yDoc, {
    params: { token },
    awareness,
    // y-websocket's tab channel lacks the generation: tabs on two generations would merge two histories.
    disableBc: true,
    connect: false,
    maxBackoffTime: maxBackoffMs,
    WebSocketPolyfill: ledgerSocket(ledger),
  });
  return {
    yDoc,
    awareness,
    provider,
    fragment: yDoc.getXmlFragment(yjsFragmentName),
    ledger,
    transport: 'none',
    loaded: false,
    ready: false,
    stored: false,
    writer: null,
    http: null,
    applied: { upTo: 0, ids: new Set() },
  };
}

function connectIfReady(conn: YjsConnection) {
  if (!conn.loaded || conn.stopped || !onlineManager.isOnline() || !conn.provider.params.token) return false;
  conn.provider.connect();
  return true;
}

function startConnection(conn: YjsConnection) {
  conn.loaded = true;
  connectIfReady(conn);
}

/** Connects after the stored document is applied, for the Step1 to carry it; a timed-out load is applied late. */
function loadConnection(conn: YjsConnection) {
  if (!getLocalUserDb()) {
    startConnection(conn);
    return seedOffline(conn);
  }
  const { provider, scope } = conn;
  const current = () => connections.get(scope.entityId) === conn && conn.provider === provider;
  const timer = setTimeout(() => {
    if (current() && !conn.loaded) startConnection(conn);
  }, storeLoadTimeoutMs);
  void loadYDoc(scope)
    .catch((error) => {
      console.warn(`[yjs] Stored document not loaded for ${scope.entityId}`, error);
      return null;
    })
    .then((stored) => {
      clearTimeout(timer);
      if (!current()) return;
      const late = conn.loaded;
      if (stored) applyStored(conn, stored);
      if (!late) startConnection(conn);
      // Only after the load answered: an earlier seed would park a slow stored copy's edits as another generation.
      if (!stored) seedOffline(conn);
    });
}

/** An offline seed is no edit of this tab; the first snapshot keeps it once the document is stored. */
const seedOrigin = Symbol('yjs-offline-seed');

/** True while the entity's create is queued: the token route answers 404 for it, which reads as a deletion. */
export const createPending = (entityId: string) =>
  queryClient
    .getMutationCache()
    .getAll()
    .some(({ state }) => state.status === 'pending' && createRowsOf(state.variables).some((row) => row.id === entityId));

export function useCreatePending(entityId: string) {
  return useSyncExternalStore(
    (onChange) => queryClient.getMutationCache().subscribe(onChange),
    () => createPending(entityId),
  );
}

/** The server builds the same seed from the same description: the next handshake merges both as one history. */
function seedOffline(conn: YjsConnection) {
  const { offlineSeed } = conn;
  if (!offlineSeed || !conn.loaded || conn.ready || conn.generation !== null || conn.stopped) return;
  if ((onlineManager.isOnline() && !offlineSeed.online) || createPending(conn.scope.entityId)) return;
  let seed: YjsSeed;
  try {
    seed = buildYjsSeed(conn.scope, offlineSeed.description);
  } catch (error) {
    conn.offlineSeed = undefined;
    return console.warn(`[yjs] No offline seed for ${conn.scope.entityId}: the description does not convert`, error);
  }
  Y.applyUpdate(conn.yDoc, seed.state, seedOrigin);
  conn.generation = seed.generation;
  conn.seedBase = { description: offlineSeed.description };
  setReady(conn);
  startStoring(conn, conn.unsynced);
  postTabMessage({ kind: 'hello', key: yDocKeyString(conn.scope), generation: seed.generation, vector: Y.encodeStateVector(conn.yDoc) });
}

/** Parks or drops a stored document with no writer started; a notice offers what it parked. */
function parkStoredRecord(record: YDocRecord, reason: UnsaveableReason) {
  void parkStoredYDoc(record, record.generation, reason)
    .then((parked) => parked && showUnsaveableNotice(parked))
    .catch((error) => console.error('[yjs] Parking stored edits failed:', error));
}

/** A load after the relay announced another generation holds another history: its unsynced edits are parked. */
function applyStored(conn: YjsConnection, stored: LoadedYDoc) {
  const { record } = stored;
  if (conn.generation !== null && conn.generation !== record.generation) return parkStoredRecord(record, 'replaced');
  Y.transact(
    conn.yDoc,
    () => {
      for (const update of stored.updates) Y.applyUpdate(conn.yDoc, update);
    },
    storageOrigin,
  );
  conn.generation = record.generation;
  if (record.seed) conn.seedBase = record.seed;
  conn.applied.upTo = Math.max(conn.applied.upTo, stored.appliedUpTo);
  conn.stored = true;
  setReady(conn);
  // The stored rows exist already: the writer needs no local row of the whole document.
  startStoring(conn, false);
  if (record.unsynced) setUnsynced(conn, true);
  // The HTTP link's handshake posted the document without the stored edits: they go as an edit.
  if (record.unsynced && conn.transport === 'http') conn.http?.queue(Y.mergeUpdates(stored.updates));
  postTabMessage({ kind: 'hello', key: yDocKeyString(conn.scope), generation: record.generation, vector: Y.encodeStateVector(conn.yDoc) });
}

function markStored(conn: YjsConnection) {
  if (conn.stored || conn.stopped) return;
  conn.stored = true;
  startStoring(conn, conn.unsynced);
}

/**
 * Waits for a sync or load: a writer started before the handshake answered would store an empty document.
 * `unsynced` adds a local row of the whole document, for edits made before.
 */
function startStoring(conn: YjsConnection, unsynced: boolean) {
  if (!conn.stored || conn.writer || conn.generation === null || conn.stopped) return;
  if (!conn.ready && !conn.provider.synced) return;
  const onChange = () => handleWriterChange(conn, writer);
  const writer = createYDocWriter(conn.scope, conn.yDoc, conn.generation, { applied: conn.applied, onChange, seed: conn.seedBase, unsynced });
  conn.writer = writer;
}

/** A clean connection proves the rows this commit wrote: a `Saved` ahead of the commit left them local. */
function handleWriterChange(conn: YjsConnection, writer: YDocWriter | null) {
  if (!writer || conn.writer !== writer) return;
  if (writer.failed !== sessionOf(conn).storageFailed) patchSession(conn, { storageFailed: writer.failed });
  guardUnload();
  if (!conn.unsynced && !writer.pending && isClean(conn)) void writer.prove({ kind: 'clean' });
}

export function findConnection(key: string): YjsConnection | undefined {
  const conn = connections.get(key.slice(key.indexOf(':') + 1));
  return conn && yDocKeyString(conn.scope) === key ? conn : undefined;
}

/** An empty Yjs update is two zero bytes. */
const holdsChanges = (update: Uint8Array) => update.byteLength > 2;

/**
 * Applies only on the same generation: a tab that rebuilt and a tab that did not hold two histories.
 * An update from another tab is never sent on, nor stored again when its tab stored it.
 */
function receiveTabMessage(message: TabMessage) {
  const conn = findConnection(message.key);
  if (!conn || conn.stopped || conn.generation !== message.generation) return;
  if (message.kind === 'hello') {
    const missing = Y.encodeStateAsUpdate(conn.yDoc, message.vector);
    if (holdsChanges(missing)) postTabMessage({ kind: 'update', key: message.key, generation: message.generation, update: missing, rowId: null });
    return;
  }
  if (message.rowId !== null) conn.applied.ids.add(message.rowId);
  applyRemoteUpdate(conn, message.update, { kind: 'tab', rowId: message.rowId });
}

onTabMessage(receiveTabMessage);

function bindProvider(conn: YjsConnection) {
  const { provider, yDoc, ledger, scope } = conn;
  const tokenQueryKey = yjsTokenKeys.entity(scope.entityType, scope.entityId);
  const tokenQueryHash = hashKey(tokenQueryKey);
  // The token the provider holds, null while none is; a refusal withdraws it.
  let token = provider.params.token || null;

  const settle = () => {
    if (conn.provider !== provider || !conn.unsynced || !isClean(conn)) return;
    setUnsynced(conn, false);
    void conn.writer?.prove({ kind: 'clean' });
    reapConnection(conn);
  };
  ledger.onChange = settle;

  // Null without a writer: a document not stored yet has no rows to prove.
  let handshake: StoreProof | null = null;
  ledger.onHandshakeSent = () => {
    handshake = conn.writer ? handshakeProof(conn) : null;
  };

  // A withdrawn token stays withdrawn across an offline blip: reconnect only while one is held.
  conn.unsubscribeOnline = onlineManager.subscribe((isOnline) => {
    if (!isOnline) {
      provider.disconnect();
      pauseTransports(conn);
      seedOffline(conn);
    } else if (!connectIfReady(conn) && conn.ready && !createPending(scope.entityId)) {
      // Opened offline, the connection never held a token and its editor may be gone: it fetches its own.
      queryClient.query(yjsTokenQueryOptions(scope)).catch(() => {});
    }
  });

  // The newest token the current socket carried: the one it opened with, then each renewal it sent.
  let socketToken = provider.params.token;
  // The open socket takes a fresher token, or the relay closes it at the expiry of the one it holds.
  const renew = (next: string) => {
    if (next === socketToken || provider.ws?.readyState !== WebSocket.OPEN) return;
    provider.ws.send(renewalFrame(next));
    socketToken = next;
  };
  // y-websocket reads the params as it opens a socket, before 'connecting'; a newer token goes out on open.
  provider.on('status', ({ status }) => {
    if (status === 'connecting') socketToken = provider.params.token;
    else if (status === 'connected') renew(provider.params.token);
  });

  // A removal is the cache's clear at sign-out, which the user watch handles.
  conn.unsubscribeToken = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.query.queryHash !== tokenQueryHash) return;
    const state: QueryState<string> = event.query.state;
    const next = tokenOf(state);
    if (next) {
      const held = token;
      token = next;
      provider.params.token = next;
      if (next === held) return;
      renew(next);
      // A provider waiting for a token connects: opened without one, or after the relay refused the last token.
      if (!provider.shouldConnect) connectIfReady(conn);
      return;
    }
    // A refused token cannot come back: the connection ends, also one opened offline that never held a token.
    const refusal = yjsTokenRefusal(state.error);
    if (!refusal) return;
    token = null;
    endUnsaveable(conn, refusal);
  });
  // Signed out: storage stays, and a hard sign-out lists these edits before it deletes the database.
  conn.unsubscribeUser = userStore.subscribe((state, prev) => {
    if (state.user || !prev.user) return;
    setUnsynced(conn, false);
    stopConnection(conn, null);
    reapConnection(conn);
  });

  // Renewed while a token is held, even unobserved; an editor's refetch gets the same cached answer.
  conn.renewTimer = setInterval(() => {
    if (token && onlineManager.isOnline()) queryClient.query(yjsTokenQueryOptions(scope)).catch(() => {});
  }, tokenCheckMs);

  // Cleared on sync, not on open: the relay closes on an unusable token only after the handshake.
  const refusedTokens = new Set<string>();
  provider.on('sync', (isSynced: boolean) => {
    patchSession(conn, { presenceLive: isSynced });
    if (!isSynced) return;
    refusedTokens.clear();
    startStoring(conn, conn.unsynced);
    settle();
  });

  provider.on('connection-close', (event: CloseEvent | null) => {
    // A local close carries no event; it and every transient close reconnect with backoff.
    if (!event || conn.stopped) return;

    // y-websocket reconnects with a newer held token; without one, the provider waits for the token watch.
    if (event.code === yjsCloseCodes.TokenInvalid) {
      refusedTokens.add(socketToken);
      if (refusedTokens.size >= maxTokenFailures) {
        console.warn(`[yjs] Circuit breaker: ${refusedTokens.size} tokens refused in a row for ${scope.entityId}`);
        stopConnection(conn, 'expired');
        return;
      }
      if (provider.params.token !== socketToken) return;
      provider.shouldConnect = false;
      // Fetched by the connection, observed or not; the token watch takes its answer, a refusal included.
      void queryClient.invalidateQueries({ queryKey: tokenQueryKey, refetchType: 'none' });
      queryClient.query(yjsTokenQueryOptions(scope)).catch(() => {});
      return;
    }

    const reason = finalCloses.get(event.code);
    if (reason) endUnsaveable(conn, reason);
  });

  // Another generation is a reseed: this document is replaced before y-websocket merges or uploads any of it.
  provider.messageHandlers[yjsMessageTypes.Generation] = (_encoder, decoder) => {
    const generation = decoding.readVarString(decoder);
    if (conn.generation === null) conn.generation = generation;
    else if (conn.generation !== generation) return rebuildConnection(conn);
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
      if (handshake) void conn.writer?.prove(handshake);
      handshake = null;
    }
    settle();
  };

  // Dropped before the socket's `Generation`, like sync frames: a broadcast can arrive ahead of it.
  provider.messageHandlers[yjsMessageTypes.Refusal] = (_encoder, decoder) => {
    if (!ledger.generationSeen) return;
    const code = decoding.readVarUint(decoder);
    patchSession(conn, { refusal: code === yjsRefusals.None ? null : (refusalOfCode.get(code) ?? 'other') });
  };

  // A local edit settles a microtask later, once y-websocket's own listener sent it.
  yDoc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === storageOrigin || origin === seedOrigin) return;
    if (origin === provider) {
      conn.writer?.append(update, false, remoteSource.kind === 'tab' ? { rowId: remoteSource.rowId } : undefined);
      return;
    }
    // A local edit opens the document for editing, also in an editor never focused (a checklist toggle).
    markStored(conn);
    conn.writer?.append(update, true);
    // Off the socket, the HTTP link posts the edit or batches it into its next handshake.
    if (conn.transport !== 'ws') conn.http?.queue(update);
    setUnsynced(conn, true);
    queueMicrotask(settle);
  });

  // y-websocket keeps reconnecting under HTTP, and its first sync hands the document back.
  conn.http = createHttpLink(conn, { onChange: settle, onEnd: (reason) => endOverHttp(conn, reason) });
  const enterHttp = async () => {
    const link = conn.http;
    if (!link || !(await link.enter()) || conn.http !== link || conn.stopped || provider.synced) return;
    setTransport(conn, 'http');
    setReady(conn);
    startStoring(conn, conn.unsynced);
    // The link may have reported its ledger before the transport was its own.
    settle();
  };
  provider.on('status', ({ status }) => {
    if (status !== 'connecting' || conn.wsDeadline || conn.transport === 'http' || provider.synced) return;
    conn.wsDeadline = setTimeout(() => {
      conn.wsDeadline = undefined;
      if (!conn.stopped && !provider.synced && onlineManager.isOnline()) void enterHttp();
    }, wsSyncDeadlineMs);
  });
  provider.on('sync', (isSynced: boolean) => {
    if (!isSynced) return;
    clearTimeout(conn.wsDeadline);
    conn.wsDeadline = undefined;
    // A post in flight settles; the socket's handshake proves the whole document by itself.
    conn.http?.leave();
    setTransport(conn, 'ws');
    setReady(conn);
  });
}

function unbindProvider(conn: YjsConnection) {
  conn.unsubscribeOnline?.();
  conn.unsubscribeToken?.();
  conn.unsubscribeUser?.();
  clearInterval(conn.renewTimer);
  clearTimeout(conn.wsDeadline);
  conn.http?.leave();
  conn.provider.destroy();
  conn.awareness.destroy();
  conn.yDoc.destroy();
}

/** Swaps in a fresh document for the reseeded server state; edits the relay never saved are parked. */
function rebuildConnection(conn: YjsConnection) {
  const { stored, unsynced, seedBase } = conn;
  // Parked either way: a tab closed before the fresh document synced offers them at its next boot.
  const parked = parkUnsaveable(conn, conn.scope, 'replaced', { notice: !seedBase });
  const pendingRebase = unsynced && seedBase ? { base: seedBase.description, state: Y.encodeStateAsUpdate(conn.yDoc), parked } : undefined;
  setUnsynced(conn, false);
  if (conn.refCount === 0 && !conn.graceTimer && !unsynced) return destroyConnection(conn);
  unbindProvider(conn);
  // A stored document stays stored: the fresh one is written whole once it synced, over the dropped generation's.
  // The server holds another generation: a seed of the same description would only be rebuilt again.
  Object.assign(conn, openDoc(conn.scope), {
    generation: null,
    wsDeadline: undefined,
    stored,
    offlineSeed: undefined,
    seedBase: undefined,
    pendingRebase,
    restoreDescription: unsynced,
  });
  patchSession(conn, { ready: false, transport: 'none', rebuilds: sessionOf(conn).rebuilds + 1, refusal: null, presenceLive: false });
  if (conn.uploading.size) announceUploads(conn);
  bindProvider(conn);
  startConnection(conn);
  // Held only to put the description back: it goes after a grace period, synced or not.
  if (conn.refCount === 0 && !conn.graceTimer) {
    conn.graceTimer = setTimeout(() => {
      conn.graceTimer = undefined;
      reapConnection(conn);
    }, gracePeriodMs);
  }
}

/** Merged edits leave their quiet park; on a conflict with the server's changes, they stay parked with a notice. */
function rebase(conn: YjsConnection, { base, state, parked }: PendingRebase) {
  conn.pendingRebase = undefined;
  const local = new Y.Doc();
  let merged = false;
  try {
    Y.applyUpdate(local, state);
    merged = rebaseSeedEdits(base, local, conn.yDoc);
  } catch (error) {
    console.warn(`[yjs] The offline edits of ${conn.scope.entityId} did not convert to blocks`, error);
  } finally {
    local.destroy();
  }
  void parked
    .then((record) => (merged ? forgetParked(record) : record && showUnsaveableNotice(record)))
    .catch((error) => console.error('[yjs] Settling parked offline edits failed:', error));
}

/** Puts the synced document's description in the caches, over parked edits they showed. */
function restoreDescription(conn: YjsConnection) {
  const { entityType, entityId, organizationId } = conn.scope;
  try {
    patchCollaborativeDescription(entityType, { id: entityId, organizationId, description: null }, descriptionOf(conn.yDoc));
  } catch (error) {
    console.warn(`[yjs] The description of ${entityId} was not put back after its edits were parked`, error);
  }
}

function acquireConnection(scope: YjsDocRef, offlineSeed?: YjsConnection['offlineSeed']): YjsConnection {
  const existing = connections.get(scope.entityId);

  if (existing) {
    if (existing.graceTimer) {
      clearTimeout(existing.graceTimer);
      existing.graceTimer = undefined;
    }
    existing.refCount++;
    return existing;
  }

  const conn: YjsConnection = {
    scope,
    ...openDoc(scope),
    refCount: 1,
    stopped: false,
    generation: null,
    unsynced: false,
    uploading: new Set(),
    offlineSeed,
  };
  bindProvider(conn);
  connections.set(scope.entityId, conn);
  loadConnection(conn);
  return conn;
}

function destroyConnection(conn: YjsConnection) {
  const { entityId } = conn.scope;
  if (connections.get(entityId) !== conn) return;
  unbindProvider(conn);
  connections.delete(entityId);
  guardUnload();
  useYjsSyncStore.setState(({ sessions }) => {
    const { [entityId]: _destroyed, ...rest } = sessions;
    return { sessions: rest };
  });
}

/** A connection with unsaved edits stays until they are saved; a stopped one keeps them for a reopened editor. */
function reapConnection(conn: YjsConnection) {
  if (conn.refCount > 0 || conn.graceTimer || conn.unsynced) return;
  destroyConnection(conn);
}

/** Keeps the connection open for an upload: its end writes the file into the document, also with no editor left. */
export interface DocumentHold {
  /** Resolves once the document can be edited; null once the connection stopped or went, or after `editableWaitMs`. */
  fragment: () => Promise<Y.XmlFragment | null>;
  /** The document as the connection holds it now, ready or not; null once the connection went. */
  fragmentNow: () => Y.XmlFragment | null;
  /** False once the connection stopped: nothing written into the document reaches a server. */
  saves: () => boolean;
  /** True once the entity went with its document: nothing is left to open. */
  deleted: () => boolean;
  /** How a toast names the document. */
  label: () => string;
  /** Ends the hold once the server saved what the upload wrote: until then the presence keeps claiming its blocks. */
  release: () => void;
}

function announceUploads(conn: YjsConnection) {
  const blocks = [...conn.uploading];
  const claim: YjsUploadsClaim | null = blocks.length
    ? {
        by: userStore.getState().user?.id ?? null,
        blocks: blocks.slice(0, yjsMaxClaimedBlocks),
        ...(blocks.length > yjsMaxClaimedBlocks && { more: true }),
      }
    : null;
  conn.awareness.setLocalStateField(yjsUploadsField, claim);
  if (claim && !conn.claimTimer) conn.claimTimer = setInterval(() => announceUploads(conn), claimRenewMs);
  if (!claim) {
    clearInterval(conn.claimTimer);
    conn.claimTimer = undefined;
  }
}

// The relay forwards presence at once but an update only once stored: a claim released with the write arrives first
function whenSaved(conn: YjsConnection, run: () => void) {
  const saved = () => !conn.unsynced || conn.stopped || connections.get(conn.scope.entityId) !== conn;
  if (saved()) return run();
  const unsubscribe = useYjsSyncStore.subscribe(() => {
    if (!saved()) return;
    unsubscribe();
    run();
  });
}

function editableFragment(conn: YjsConnection): Promise<Y.XmlFragment | null> {
  const answer = () => (conn.stopped || connections.get(conn.scope.entityId) !== conn ? null : conn.ready ? conn.fragment : undefined);
  const now = answer();
  if (now !== undefined) return Promise.resolve(now);
  return new Promise((resolve) => {
    let unsubscribe = () => {};
    const done = (fragment: Y.XmlFragment | null) => {
      unsubscribe();
      clearTimeout(timer);
      resolve(fragment);
    };
    const timer = setTimeout(() => done(null), editableWaitMs);
    unsubscribe = useYjsSyncStore.subscribe(() => {
      const next = answer();
      if (next !== undefined) done(next);
    });
  });
}

// A stopped connection takes no hold: nothing written into it could be saved
function holdConnection(conn: YjsConnection, blockIds: string[]): DocumentHold | null {
  const { scope } = conn;
  if (conn.stopped || connections.get(scope.entityId) !== conn) return null;
  acquireConnection(scope);
  for (const id of blockIds) conn.uploading.add(id);
  announceUploads(conn);
  let released = false;
  return {
    fragment: () => editableFragment(conn),
    fragmentNow: () => (connections.get(scope.entityId) === conn ? conn.fragment : null),
    saves: () => !conn.stopped && connections.get(scope.entityId) === conn,
    deleted: () => sessionOf(conn).deleted,
    label: () => yDocLabel({ entityId: scope.entityId, entityType: scope.entityType, firstLine: firstLineOf(conn.fragment) }),
    release: () => {
      if (released) return;
      released = true;
      whenSaved(conn, () => {
        for (const id of blockIds) conn.uploading.delete(id);
        announceUploads(conn);
        if (connections.get(scope.entityId) === conn) releaseConnection(scope.entityId);
      });
    },
  };
}

/** Unsynced edits a connection holds in memory only: no database stores them, or storing them failed. */
export interface UnstoredYDoc {
  entityId: string;
  yDoc: Y.Doc;
}

/** Reports connections whose edits no database stores; edits waiting for their commit count as stored. */
export function watchUnstoredYDocs(onChange: (docs: UnstoredYDoc[]) => void): () => void {
  let emitted: string | undefined;
  const emit = () => {
    const docs = [...connections]
      .filter(([, conn]) => conn.unsynced && (!conn.writer || conn.writer.failed))
      .map(([entityId, conn]) => ({ entityId, yDoc: conn.yDoc }));
    const ids = docs.map((doc) => doc.entityId).join();
    if (ids === emitted) return;
    emitted = ids;
    onChange(docs);
  };
  emit();
  return useYjsSyncStore.subscribe(emit);
}

/** How long boot resume waits for a background connection to upload before it opens the next one. */
const resumeWaitMs = 60_000;
const resumePollMs = 1_000;

/** Uploads a stored document's unsynced edits with no editor; resolves when done or after `resumeWaitMs`. */
export async function resumeConnection(record: YDocRecord): Promise<void> {
  const { entityType, entityId, tenantId, organizationId } = record;
  if (connections.has(entityId)) return;
  const scope: YjsDocRef = { entityType, entityId, tenantId, organizationId };
  if (!heldToken(scope)) {
    try {
      await queryClient.query(yjsTokenQueryOptions(scope));
    } catch (error) {
      // A refusal parks the edits; a network failure retries once back online.
      const refusal = yjsTokenRefusal(error);
      if (!refusal) return console.warn(`[yjs] No token to resume ${entityType}:${entityId}`, error);
      return parkStoredRecord(record, refusal);
    }
  }
  if (connections.has(entityId)) return;
  const conn = acquireConnection(scope);
  releaseConnection(entityId);

  await new Promise<void>((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const done = connections.get(entityId) !== conn || conn.stopped || (conn.loaded && !conn.unsynced);
      if (!done && Date.now() - started < resumeWaitMs) return;
      clearInterval(timer);
      resolve();
    }, resumePollMs);
  });
}

function releaseConnection(entityId: string) {
  const conn = connections.get(entityId);
  if (!conn) return;

  conn.refCount--;
  if (conn.refCount > 0) return;
  // A stopped connection skips the grace period; only unsaved edits keep it, for the reopened editor.
  if (conn.stopped) return reapConnection(conn);
  conn.graceTimer = setTimeout(() => {
    conn.graceTimer = undefined;
    reapConnection(conn);
  }, gracePeriodMs);
}

/** The connection stays for a grace period after the last unmount, and while it holds unsaved edits. */
export function useYjsConnection({
  enabled,
  offlineSeed,
  entityType,
  entityId,
  tenantId,
  organizationId,
}: YjsDocRef & { enabled: boolean; offlineSeed?: YjsConnection['offlineSeed'] }) {
  const [conn, setConn] = useState<YjsConnection | null>(() => (enabled ? (connections.get(entityId) ?? null) : null));
  // Read as the connection opens: a later description is one the document wrote itself.
  const offlineSeedRef = useLatestRef(offlineSeed);

  useEffect(() => {
    if (!enabled) {
      setConn(null);
      return;
    }
    setConn(acquireConnection({ entityType, entityId, tenantId, organizationId }, offlineSeedRef.current));
    return () => {
      releaseConnection(entityId);
      setConn(null);
    };
  }, [enabled, entityType, entityId, tenantId, organizationId, offlineSeedRef]);

  const session = useYjsSyncStore((state) => state.sessions[entityId]) ?? initialSession;

  if (!conn) return null;
  return {
    awareness: conn.awareness,
    fragment: conn.fragment,
    ...session,
    /** Called on focus: a warm editor that was never focused stores nothing. */
    markStored: () => markStored(conn),
    holdDocument: (blockIds: string[]) => holdConnection(conn, blockIds),
  };
}

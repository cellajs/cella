// review:unreviewed

import { type Mutation, onlineManager } from '@tanstack/react-query';
import type { YjsDocKey } from 'shared';
import type { YjsRejection } from 'shared/documents/yjs-protocol';
import type { Awareness } from 'y-protocols/awareness';
import type { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { create } from 'zustand';
import { holdUnload } from '~/hooks/use-before-unload';
import type { HttpLink } from '~/modules/common/yjs/http-transport';
import type { ServerEndReason } from '~/modules/common/yjs/query';
import type { AppliedRows, StoreProof, YDocWriter } from '~/modules/common/yjs/store-writer';
import { yDocKeyString } from '~/modules/common/yjs/tab-channel';
import type { ParkedYDocEntry, YDocEntry } from '~/query/local-user-db';
import { queryClient } from '~/query/query-client';
import { createRowsOf } from '~/query/writes/mutation-variables';

const gracePeriodMs = 30_000;

export type EndReason = ServerEndReason | 'expired' | 'signed-out';

/** Active transport for a ready document. */
type Transport = 'none' | 'ws' | 'http';

/** Moves forward only, except a reseed rebuild returns to `syncing`. */
type ConnectionPhase =
  | { phase: 'loading' } // Reading stored state before connecting.
  | { phase: 'syncing' } // Waiting for initial sync.
  | { phase: 'ready'; transport: Transport } // Editable; `none` while offline or switching transports.
  | { phase: 'ended'; reason: EndReason; wasReady: boolean }; // Terminal; ready documents become read-only.

interface ConnectionFlags {
  /** True while local edits are not yet saved on the server. */
  unsaved: boolean;
  /** Incremented on each reseed rebuild so the editor remounts on the new fragment. */
  rebuilds: number;
  /** True after persistent storage fails permanently; edits remain in memory until synced. */
  storageFailed: boolean;
  /** Relay rejection reason (kept across HTTP fallback, which does not report it). */
  rejection: YjsRejection | 'other' | null;
  /** True while the relay WebSocket is synced and delivering presence. */
  presenceLive: boolean;
}

export type ConnectionState = ConnectionPhase & ConnectionFlags;

/** Per-document runtime state replaced on each reseed rebuild. */
export interface DocParts {
  yDoc: Y.Doc;
  awareness: Awareness;
  fragment: Y.XmlFragment;
  provider: WebsocketProvider;
  /** HTTP fallback transport when the relay is unreachable. */
  link: HttpLink;
  /** True once the relay confirms every sent edit. */
  socketClean: () => boolean;
  /** Tears down listeners and timers for this document instance. */
  release: () => void;
  /** IndexedDB writer; null when not stored or no user database is open. */
  writer: YDocWriter | null;
  /** Stored update rows already applied, used as handshake proof. */
  applied: AppliedRows;
}

/** Unsaved edits from a reseeded document held without a notice until rebase completes. */
export interface PendingRebase {
  base: string | null;
  state: Uint8Array;
  parked: Promise<ParkedYDocEntry | null>;
}

/** Collaborative document connection and sync/storage state for one entity. */
export interface YjsConnection {
  docRef: YjsDocKey;
  parts: DocParts;
  /** True once persisted in the per-user database (opened for editing). */
  stored: boolean;
  /** Active history seed id; receiving a different id triggers a rebuild. */
  seedId: string | null;
  /** Cached description for offline seeding; `online` also seeds when token fetch times out. */
  offlineSeed?: { description: string | null; online?: boolean };
  /** Base description for building the offline seed, kept for rebase after reseed. */
  seedBase?: YDocEntry['seed'];
  /** Unsaved edits queued to rebase onto the rebuilt document after sync. */
  pendingRebase?: PendingRebase;
  /** True after a rebuild parked edits so query caches restore the synced description. */
  restorePending?: boolean;
  /** Timer that switches to HTTP fallback if the WebSocket fails to sync in time. */
  wsDeadline?: ReturnType<typeof setTimeout>;
  refCount: number;
  /** Block ids with active uploads claimed in presence (preserved across rebuilds). */
  uploading: Set<string>;
  claimTimer?: ReturnType<typeof setInterval>;
  graceTimer?: ReturnType<typeof setTimeout>;
  /** Unsubscribes the sign-out listener (kept after end to destroy ended connections on sign-out). */
  unsubscribeUser: () => void;
}

/** Active connections keyed by entity id; mutated outside React render. */
export const connections = new Map<string, YjsConnection>();

export const initialState: ConnectionState = {
  phase: 'loading',
  unsaved: false,
  rebuilds: 0,
  storageFailed: false,
  rejection: null,
  presenceLive: false,
};

/** Connection states keyed by entity id. */
export const useConnectionStore = create<Record<string, ConnectionState>>(() => ({}));

/** Returns the connection's current state, or `initialState` if unregistered. */
export const stateOf = (conn: YjsConnection): ConnectionState =>
  (connections.get(conn.docRef.entityId) === conn && useConnectionStore.getState()[conn.docRef.entityId]) || initialState;

/** Ignores updates from a destroyed connection whose writer is still flushing. */
export function writeState(conn: YjsConnection, next: (state: ConnectionState) => ConnectionState) {
  const { entityId } = conn.docRef;
  if (connections.get(entityId) !== conn) return;
  useConnectionStore.setState((states) => ({ [entityId]: next(states[entityId] ?? initialState) }));
}

export const patchFlags = (conn: YjsConnection, flags: Partial<ConnectionFlags>) => writeState(conn, (state) => ({ ...state, ...flags }));

export const setPhase = (conn: YjsConnection, phase: ConnectionPhase) =>
  writeState(conn, ({ unsaved, rebuilds, storageFailed, rejection, presenceLive }) => ({
    unsaved,
    rebuilds,
    storageFailed,
    rejection,
    presenceLive,
    ...phase,
  }));

/** True while `parts` belongs to the currently registered connection. */
export const isCurrent = (conn: YjsConnection, parts: DocParts) => connections.get(conn.docRef.entityId) === conn && conn.parts === parts;

export const isOpen = (conn: YjsConnection) => connections.get(conn.docRef.entityId) === conn && stateOf(conn).phase !== 'ended';

export const transportOf = (conn: YjsConnection): Transport => {
  const state = stateOf(conn);
  return state.phase === 'ready' ? state.transport : 'none';
};

export function setTransport(conn: YjsConnection, transport: Transport) {
  const state = stateOf(conn);
  if (state.phase === 'ready' && state.transport !== transport) setPhase(conn, { phase: 'ready', transport });
}

/** Transitions `loading` or `syncing` to `ready`; returns false if already ready or ended. */
export function setReady(conn: YjsConnection, transport: Transport): boolean {
  const { phase } = stateOf(conn);
  if (phase !== 'loading' && phase !== 'syncing') return false;
  setPhase(conn, { phase: 'ready', transport });
  return true;
}

/** Records the first seed id and returns true if `seedId` matches, false on a reseed. */
export function adoptSeedId(conn: YjsConnection, seedId: string): boolean {
  conn.seedId ??= seedId;
  return conn.seedId === seedId;
}

export function connectIfReady(conn: YjsConnection) {
  const { phase } = stateOf(conn);
  if (phase === 'loading' || phase === 'ended' || !onlineManager.isOnline() || !conn.parts.provider.params.token) return false;
  conn.parts.provider.connect();
  return true;
}

/** Advances past `loading` and initiates the WebSocket connection if ready. */
export function startConnection(conn: YjsConnection) {
  if (stateOf(conn).phase === 'loading') setPhase(conn, { phase: 'syncing' });
  connectIfReady(conn);
}

let releaseUnload: (() => void) | undefined;

// True when unsaved edits exist only in memory or in a pending IndexedDB commit.
const holdsUnstoredEdits = (conn: YjsConnection) => {
  const { writer } = conn.parts;
  return stateOf(conn).unsaved && (!writer || writer.failed || writer.pending);
};

export function guardUnload() {
  if ([...connections.values()].some(holdsUnstoredEdits)) releaseUnload ??= holdUnload();
  else {
    releaseUnload?.();
    releaseUnload = undefined;
  }
}

export function setUnsaved(conn: YjsConnection, unsaved: boolean) {
  if (stateOf(conn).unsaved === unsaved) return;
  patchFlags(conn, { unsaved });
  guardUnload();
}

// True once the active transport confirms the server holds every edit.
const isClean = (conn: YjsConnection) => (transportOf(conn) === 'http' ? conn.parts.link.clean : conn.parts.socketClean());

/** Snapshots the stored row ids covered by a handshake proof. */
export const handshakeProof = ({ applied }: DocParts): StoreProof => ({
  type: 'handshake',
  applied: { upTo: applied.upTo, ids: new Set(applied.ids) },
});

/** Marks a clean connection saved, proves its stored rows, and reaps it if unreferenced. */
export function settleConnection(conn: YjsConnection, parts: DocParts) {
  if (!isCurrent(conn, parts) || !stateOf(conn).unsaved || !isClean(conn)) return;
  setUnsaved(conn, false);
  void parts.writer?.prove({ type: 'clean' });
  reapConnection(conn);
}

/** Syncs writer failure state and proves rows committed after the transport was already clean. */
export function handleWriterChange(conn: YjsConnection, writer: YDocWriter | null) {
  if (!writer || conn.parts.writer !== writer) return;
  const state = stateOf(conn);
  if (writer.failed !== state.storageFailed) patchFlags(conn, { storageFailed: writer.failed });
  guardUnload();
  if (!state.unsaved && !writer.pending && isClean(conn)) void writer.prove({ type: 'clean' });
}

// Distinguishes non-relay updates applied with `provider` as their Yjs origin.
type RemoteSource = { type: 'relay' } | { type: 'http' } | { type: 'tab'; rowId: number | null };

const relaySource: RemoteSource = { type: 'relay' };
let remoteSource: RemoteSource = relaySource;

export const remoteSourceNow = () => remoteSource;

/** Applies a non-relay update using `provider` as origin so y-websocket does not rebroadcast it. */
export function applyRemoteUpdate(conn: YjsConnection, update: Uint8Array, source: Exclude<RemoteSource, { type: 'relay' }>) {
  remoteSource = source;
  try {
    Y.applyUpdate(conn.parts.yDoc, update, conn.parts.provider);
  } finally {
    remoteSource = relaySource;
  }
}

export function findConnection(key: string): YjsConnection | undefined {
  const conn = connections.get(key.slice(key.indexOf(':') + 1));
  return conn && yDocKeyString(conn.docRef) === key ? conn : undefined;
}

export const createOf = (entityId: string) => ({
  predicate: ({ state }: Mutation) => createRowsOf(state.variables).some((row) => row.id === entityId),
});

/** True while the entity's create mutation is queued (avoids treating a 404 token response as deletion). */
export const createPending = (entityId: string) => queryClient.isMutating(createOf(entityId)) > 0;

export function retainConnection(conn: YjsConnection) {
  clearTimeout(conn.graceTimer);
  conn.graceTimer = undefined;
  conn.refCount++;
}

export function startGrace(conn: YjsConnection) {
  conn.graceTimer = setTimeout(() => {
    conn.graceTimer = undefined;
    reapConnection(conn);
  }, gracePeriodMs);
}

/** Releases listeners and destroys the document, provider, and awareness instances. */
export function closeParts(conn: YjsConnection) {
  const { parts } = conn;
  parts.release();
  clearTimeout(conn.wsDeadline);
  conn.wsDeadline = undefined;
  parts.link.leave();
  parts.provider.destroy();
  parts.awareness.destroy();
  parts.yDoc.destroy();
}

export function destroyConnection(conn: YjsConnection) {
  const { entityId } = conn.docRef;
  if (connections.get(entityId) !== conn) return;
  conn.unsubscribeUser();
  closeParts(conn);
  connections.delete(entityId);
  guardUnload();
  useConnectionStore.setState(({ [entityId]: _destroyed, ...rest }) => rest, true);
}

/** Destroys an unreferenced connection once its grace timer expires and no unsaved edits remain. */
export function reapConnection(conn: YjsConnection) {
  if (conn.refCount > 0 || conn.graceTimer || stateOf(conn).unsaved) return;
  destroyConnection(conn);
}

export function releaseConnection(entityId: string) {
  const conn = connections.get(entityId);
  if (!conn) return;

  conn.refCount--;
  if (conn.refCount > 0) return;
  // Ended connections skip the grace period and stay only if holding unsaved edits.
  if (stateOf(conn).phase === 'ended') return reapConnection(conn);
  startGrace(conn);
}

/** Subscribes to entity ids whose unsaved edits exist only in memory or failed storage. */
export function watchUnstoredYDocs(onChange: (entityIds: string[]) => void): () => void {
  let emitted: string | undefined;
  const emit = () => {
    const ids = [...connections.values()].filter(holdsUnstoredEdits).map((conn) => conn.docRef.entityId);
    if (ids.join() === emitted) return;
    emitted = ids.join();
    onChange(ids);
  };
  emit();
  return useConnectionStore.subscribe(emit);
}

// review:unreviewed

import { type Mutation, onlineManager } from '@tanstack/react-query';
import type { YjsDocRef } from 'shared';
import type { YjsRefusal } from 'shared/documents/yjs-protocol';
import type { Awareness } from 'y-protocols/awareness';
import type { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { create } from 'zustand';
import { holdUnload } from '~/hooks/use-before-unload';
import type { HttpLink } from '~/modules/common/yjs/http-transport';
import type { FinalAnswer } from '~/modules/common/yjs/query';
import type { AppliedRows, StoreProof, YDocWriter } from '~/modules/common/yjs/store-writer';
import { yDocKeyString } from '~/modules/common/yjs/tab-channel';
import type { ParkedYDocRecord, YDocRecord } from '~/query/local-user-db';
import { queryClient } from '~/query/query-client';
import { createRowsOf } from '~/query/writes/mutation-variables';

const gracePeriodMs = 30_000;

export type EndReason = FinalAnswer | 'expired' | 'signed-out';

/** The transport syncing a ready document: the relay's socket, the API's HTTP routes, or none. */
type Transport = 'none' | 'ws' | 'http';

/** Moves only forward, except that a rebuild goes back to `syncing`. */
type ConnectionPhase =
  | { phase: 'loading' } // the stored copy is read: nothing connects
  | { phase: 'syncing' } // no editable document yet
  | { phase: 'ready'; transport: Transport } // editable; `none` offline or between transports
  | { phase: 'ended'; reason: EndReason; wasReady: boolean }; // for good: a ready document shows read-only

interface ConnectionFlags {
  /** True while the document holds local edits no server has saved. */
  unsaved: boolean;
  /** How often a reseed rebuilt the document; the editor remounts on each new fragment. */
  rebuilds: number;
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

export type ConnectionState = ConnectionPhase & ConnectionFlags;

/** What a connection holds per document: a rebuild replaces all of it. */
export interface DocParts {
  yDoc: Y.Doc;
  /** Cursors and presence; it lives as long as the document, over either transport. */
  awareness: Awareness;
  fragment: Y.XmlFragment;
  provider: WebsocketProvider;
  /** Carries the document while the relay is out of reach. */
  link: HttpLink;
  /** True once the relay holds every edit of the document. */
  socketClean: () => boolean;
  /** Ends the document's watches and timers. */
  release: () => void;
  /** Writes the document's updates to the per-user database; null while it is not stored, or without a database. */
  writer: YDocWriter | null;
  /** The stored update rows the document holds, which a saved handshake proves the server holds too. */
  applied: AppliedRows;
}

/** The edits of a seeded document a rebuild replaced, parked with no notice until the rebase answers. */
export interface PendingRebase {
  base: string | null;
  state: Uint8Array;
  parked: Promise<ParkedYDocRecord | null>;
}

/** One entity's collaborative document and everything that syncs and stores it; its state is in `useConnectionStore`. */
export interface YjsConnection {
  docRef: YjsDocRef;
  parts: DocParts;
  /** True once the document is kept in the per-user database: opened for editing. */
  stored: boolean;
  /** Set from the stored record, the offline seed or the first announcement; a different one later is a reseed. */
  generation: string | null;
  /**
   * The cached description the document is seeded from while offline with no stored copy; undefined never seeds.
   * `online` seeds while the browser is online too: the host stopped waiting for a token the API never answered.
   */
  offlineSeed?: { description: string | null; online?: boolean };
  /** The description the offline seed was built from; a rebase carries the document's edits since that seed. */
  seedBase?: YDocRecord['seed'];
  /** Unsaved edits of a rebuilt seeded document, which go into the fresh document as blocks once it synced. */
  pendingRebase?: PendingRebase;
  /** True after a rebuild parked edits the caches show: the fresh document's description replaces them once synced. */
  restoreDescription?: boolean;
  /** On expiry with the socket not synced, HTTP takes over if the API answers. */
  wsDeadline?: ReturnType<typeof setTimeout>;
  refCount: number;
  /** Blocks this tab's uploads write their files into on completion; presence claims them, also after a rebuild. */
  uploading: Set<string>;
  claimTimer?: ReturnType<typeof setInterval>;
  graceTimer?: ReturnType<typeof setTimeout>;
  /** Ends the signed-in user's watch, which an end keeps: a sign-out destroys an ended connection that kept edits. */
  unsubscribeUser: () => void;
}

/** Each entity's connection, by its id; changed outside React render only. */
export const connections = new Map<string, YjsConnection>();

export const initialState: ConnectionState = {
  phase: 'loading',
  unsaved: false,
  rebuilds: 0,
  storageFailed: false,
  refusal: null,
  presenceLive: false,
};

/** Each connection's state, by its entity id: the one copy, read by the hook and by every imperative reader. */
export const useConnectionStore = create<Record<string, ConnectionState>>(() => ({}));

/** The initial state for a connection the registry no longer holds. */
export const stateOf = (conn: YjsConnection): ConnectionState =>
  (connections.get(conn.docRef.entityId) === conn && useConnectionStore.getState()[conn.docRef.entityId]) || initialState;

/** A destroyed connection's writer still reports its last flush, which must not reach the document's next connection. */
export function writeState(conn: YjsConnection, next: (state: ConnectionState) => ConnectionState) {
  const { entityId } = conn.docRef;
  if (connections.get(entityId) !== conn) return;
  useConnectionStore.setState((states) => ({ [entityId]: next(states[entityId] ?? initialState) }));
}

export const patchFlags = (conn: YjsConnection, flags: Partial<ConnectionFlags>) => writeState(conn, (state) => ({ ...state, ...flags }));

export const setPhase = (conn: YjsConnection, phase: ConnectionPhase) =>
  writeState(conn, ({ unsaved, rebuilds, storageFailed, refusal, presenceLive }) => ({
    unsaved,
    rebuilds,
    storageFailed,
    refusal,
    presenceLive,
    ...phase,
  }));

/** True while `parts` is the registered connection's document: a callback bound to an older one does nothing. */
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

/** Moves a loading or syncing connection to ready; false when it was ready or ended already. */
export function setReady(conn: YjsConnection, transport: Transport): boolean {
  const { phase } = stateOf(conn);
  if (phase !== 'loading' && phase !== 'syncing') return false;
  setPhase(conn, { phase: 'ready', transport });
  return true;
}

/** The first announcement sets the generation; false: another generation, a reseed. */
export function adoptGeneration(conn: YjsConnection, generation: string): boolean {
  conn.generation ??= generation;
  return conn.generation === generation;
}

export function connectIfReady(conn: YjsConnection) {
  const { phase } = stateOf(conn);
  if (phase === 'loading' || phase === 'ended' || !onlineManager.isOnline() || !conn.parts.provider.params.token) return false;
  conn.parts.provider.connect();
  return true;
}

/** The stored copy was applied, or its load timed out: the provider connects from now on. */
export function startConnection(conn: YjsConnection) {
  if (stateOf(conn).phase === 'loading') setPhase(conn, { phase: 'syncing' });
  connectIfReady(conn);
}

/** Set while a connection holds unstored edits. */
let releaseUnload: (() => void) | undefined;

/**
 * True while unsaved edits live only in this tab: stored edits survive the tab and resume at the next load.
 * A pending commit counts for the unload guard; sign-out flushes the store before it reads.
 */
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

/** True once the current transport proves the server holds every edit. */
const isClean = (conn: YjsConnection) => (transportOf(conn) === 'http' ? conn.parts.link.clean : conn.parts.socketClean());

/** What a handshake proves once the server holds it: every stored row the document holds now. */
export const handshakeProof = ({ applied }: DocParts): StoreProof => ({
  type: 'handshake',
  applied: { upTo: applied.upTo, ids: new Set(applied.ids) },
});

/** Once the transport proves the server holds every edit, the rows are proven and an unheld connection goes. */
export function settleConnection(conn: YjsConnection, parts: DocParts) {
  if (!isCurrent(conn, parts) || !stateOf(conn).unsaved || !isClean(conn)) return;
  setUnsaved(conn, false);
  void parts.writer?.prove({ type: 'clean' });
  reapConnection(conn);
}

/** A clean connection proves the rows this commit wrote: a `Saved` ahead of the commit left them local. */
export function handleWriterChange(conn: YjsConnection, writer: YDocWriter | null) {
  if (!writer || conn.parts.writer !== writer) return;
  const state = stateOf(conn);
  if (writer.failed !== state.storageFailed) patchFlags(conn, { storageFailed: writer.failed });
  guardUnload();
  if (!state.unsaved && !writer.pending && isClean(conn)) void writer.prove({ type: 'clean' });
}

/** Where an update with the provider as origin came from: the relay, unless `applyRemoteUpdate` says otherwise. */
type RemoteSource = { type: 'relay' } | { type: 'http' } | { type: 'tab'; rowId: number | null };

const relaySource: RemoteSource = { type: 'relay' };
let remoteSource: RemoteSource = relaySource;

export const remoteSourceNow = () => remoteSource;

/** The provider as origin stops y-websocket sending the update on; Yjs runs the `update` listener inside the apply. */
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

/** True while the entity's create is queued: the token route answers 404 for it, which reads as a deletion. */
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

/** Ends a document's watches and destroys it with its provider and presence. */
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

/** A connection with unsaved edits stays until they are saved; an ended one keeps them for a reopened editor. */
export function reapConnection(conn: YjsConnection) {
  if (conn.refCount > 0 || conn.graceTimer || stateOf(conn).unsaved) return;
  destroyConnection(conn);
}

export function releaseConnection(entityId: string) {
  const conn = connections.get(entityId);
  if (!conn) return;

  conn.refCount--;
  if (conn.refCount > 0) return;
  // An ended connection skips the grace period; only unsaved edits keep it, for the reopened editor.
  if (stateOf(conn).phase === 'ended') return reapConnection(conn);
  startGrace(conn);
}

/** Unsaved edits a connection holds in memory only: no database stores them, or storing them failed. */
export interface UnstoredYDoc extends YjsDocRef {
  yDoc: Y.Doc;
}

/** Reports connections whose edits no database stores. */
export function watchUnstoredYDocs(onChange: (docs: UnstoredYDoc[]) => void): () => void {
  let emitted: string | undefined;
  const emit = () => {
    const docs = [...connections.values()].filter(holdsUnstoredEdits).map((conn) => ({ ...conn.docRef, yDoc: conn.parts.yDoc }));
    const ids = docs.map((doc) => doc.entityId).join();
    if (ids === emitted) return;
    emitted = ids;
    onChange(docs);
  };
  emit();
  return useConnectionStore.subscribe(emit);
}

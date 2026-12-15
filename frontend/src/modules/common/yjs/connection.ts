// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import i18n from 'i18next';
import type { YjsDocRef } from 'shared';
import { yjsFragmentName } from 'shared/documents/yjs-protocol';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import type { TKey } from '~/lib/i18n-locales';
import { toaster } from '~/modules/common/toaster/toaster';
import {
  loadConnection,
  markStored,
  rebase,
  restoreDescription,
  seedOffline,
  seedOrigin,
  startStoring,
} from '~/modules/common/yjs/connection-document';
import {
  adoptGeneration,
  applyRemoteUpdate,
  closeParts,
  connectIfReady,
  connections,
  createPending,
  type DocParts,
  destroyConnection,
  type EndReason,
  handshakeProof,
  isCurrent,
  isOpen,
  patchFlags,
  reapConnection,
  releaseConnection,
  remoteSourceNow,
  retainConnection,
  setPhase,
  setReady,
  setTransport,
  settleConnection,
  setUnsaved,
  startConnection,
  startGrace,
  stateOf,
  transportOf,
  useConnectionStore,
  writeState,
  type YjsConnection,
} from '~/modules/common/yjs/connection-state';
import { announceUploads } from '~/modules/common/yjs/document-hold';
import { wsSyncDeadlineMs } from '~/modules/common/yjs/http-transport';
import { parkEdits, parkStoredEdits } from '~/modules/common/yjs/parked-edits';
import { type FinalAnswer, yjsTokenQueryOptions, yjsTokenRefusal } from '~/modules/common/yjs/query';
import { bindSocket, heldToken } from '~/modules/common/yjs/socket-transport';
import { storageOrigin } from '~/modules/common/yjs/store-writer';
import { userStore } from '~/modules/user/user-store';
import type { YDocRecord } from '~/query/local-user-db';
import { queryClient } from '~/query/query-client';

/** How long boot resume waits for a background connection to upload before it opens the next one. */
const resumeWaitMs = 60_000;

const endMessages: Partial<Record<EndReason, TKey>> = {
  denied: 'error:no_permission_to_edit.text',
  refused: 'error:sync_failed.text',
  expired: 'error:sync_token_expired.text',
};

/** Offline or ended, no transport carries an edit; back online, the provider's next attempt rearms the deadline. */
function pauseTransports(conn: YjsConnection) {
  clearTimeout(conn.wsDeadline);
  conn.wsDeadline = undefined;
  conn.parts.link.leave();
  setTransport(conn, 'none');
}

/** Ready over `transport`; the first time after a rebuild, parked edits rebase and the caches take the fresh description. */
function becomeReady(conn: YjsConnection, transport: 'ws' | 'http') {
  if (!setReady(conn, transport)) return setTransport(conn, transport);
  if (conn.pendingRebase) rebase(conn, conn.pendingRebase);
  if (!conn.restoreDescription) return;
  conn.restoreDescription = false;
  restoreDescription(conn);
  reapConnection(conn);
}

/** In order: presence, transport, storing, settle, then ready; a step that ends or destroys the connection ends it. */
function socketSynced(conn: YjsConnection, parts: DocParts, synced: boolean) {
  patchFlags(conn, { presenceLive: synced });
  if (!synced) return;
  clearTimeout(conn.wsDeadline);
  conn.wsDeadline = undefined;
  // A post in flight settles; the socket's handshake proves the whole document by itself.
  parts.link.leave();
  setTransport(conn, 'ws');
  startStoring(conn, stateOf(conn).unsaved);
  settleConnection(conn, parts);
  if (isCurrent(conn, parts)) becomeReady(conn, 'ws');
}

async function enterHttp(conn: YjsConnection, parts: DocParts) {
  if (!(await parts.link.enter()) || !isCurrent(conn, parts) || stateOf(conn).phase === 'ended' || parts.provider.synced) return;
  becomeReady(conn, 'http');
  if (!isCurrent(conn, parts)) return;
  startStoring(conn, stateOf(conn).unsaved);
  // The link may have reported its ledger before the transport was its own.
  settleConnection(conn, parts);
}

function armHttpDeadline(conn: YjsConnection, parts: DocParts) {
  if (conn.wsDeadline || transportOf(conn) === 'http' || parts.provider.synced) return;
  conn.wsDeadline = setTimeout(() => {
    conn.wsDeadline = undefined;
    if (isOpen(conn) && !parts.provider.synced && onlineManager.isOnline()) void enterHttp(conn, parts);
  }, wsSyncDeadlineMs);
}

/** A fresh document bound to the relay and the API; `connOf` answers once the connection holds it. */
function openParts(docRef: YjsDocRef, connOf: () => YjsConnection): DocParts {
  const yDoc = new Y.Doc();
  const awareness = new Awareness(yDoc);
  const socket = bindSocket({
    docRef,
    yDoc,
    awareness,
    generation: () => connOf().generation,
    adoptGeneration: (generation) => adoptGeneration(connOf(), generation),
    unsaved: () => stateOf(connOf()).unsaved,
    handshakeProof: () => handshakeProof(parts),
    prove: (proof) => {
      if (isCurrent(connOf(), parts)) parts.writer?.prove(proof).catch((error) => console.error('[yjs] Storing a handshake proof failed', error));
    },
    applyRemote: (update) => applyRemoteUpdate(connOf(), update, { type: 'http' }),
    watched: () => connOf().refCount > 0,
    onChange: () => settleConnection(connOf(), parts),
    onEnd: (reason) => (reason === 'replaced' ? rebuildConnection(connOf()) : endConnection(connOf(), reason)),
    ended: () => stateOf(connOf()).phase === 'ended',
    connect: () => void connectIfReady(connOf()),
    onConnecting: () => armHttpDeadline(connOf(), parts),
    onSync: (synced) => socketSynced(connOf(), parts, synced),
    onRefusal: (refusal) => patchFlags(connOf(), { refusal }),
    onExpired: () => stopConnection(connOf(), 'expired'),
  });

  // A local edit settles a microtask later, once y-websocket's own listener sent it.
  yDoc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === storageOrigin || origin === seedOrigin) return;
    if (origin === socket.provider) {
      const source = remoteSourceNow();
      parts.writer?.append(update, false, source.type === 'tab' ? { rowId: source.rowId } : undefined);
      return;
    }
    const conn = connOf();
    // A local edit opens the document for editing, also in an editor never focused (a checklist toggle).
    markStored(conn);
    parts.writer?.append(update, true);
    // Off the socket, the HTTP link posts the edit or batches it into its next handshake.
    if (transportOf(conn) !== 'ws') parts.link.queue(update);
    setUnsaved(conn, true);
    queueMicrotask(() => settleConnection(conn, parts));
  });

  // An ended connection never reconnects: `connectIfReady` reads the phase.
  const unsubscribeOnline = onlineManager.subscribe((isOnline) => {
    const conn = connOf();
    if (!isOnline) {
      socket.provider.disconnect();
      pauseTransports(conn);
      seedOffline(conn);
    } else if (!connectIfReady(conn) && stateOf(conn).phase === 'ready' && !createPending(docRef.entityId)) {
      // Opened offline, the connection never held a token and its editor may be gone: it fetches its own.
      queryClient.query(yjsTokenQueryOptions(docRef)).catch(() => {});
    }
  });

  const parts: DocParts = {
    yDoc,
    awareness,
    fragment: yDoc.getXmlFragment(yjsFragmentName),
    provider: socket.provider,
    link: socket.link,
    socketClean: socket.clean,
    release: () => {
      socket.release();
      unsubscribeOnline();
    },
    writer: null,
    applied: { upTo: 0, ids: new Set() },
  };
  return parts;
}

/** Ends a connection for good and turns the editor read-only; nothing typed after the end is lost. */
function stopConnection(conn: YjsConnection, reason: EndReason, toast = true) {
  const state = stateOf(conn);
  if (state.phase === 'ended') return;
  conn.parts.release();
  conn.parts.provider.disconnect();
  pauseTransports(conn);
  setPhase(conn, { phase: 'ended', reason, wasReady: state.phase === 'ready' });
  const message = endMessages[reason];
  if (message && toast) toaster.warning(i18n.t(message));
}

/** Ends a connection whose edits nothing can save: they are parked, and a notice offering them replaces the toast. */
function endConnection(conn: YjsConnection, reason: FinalAnswer) {
  const { unsaved } = stateOf(conn);
  void parkEdits({ ...conn.parts, unsaved }, conn.docRef, reason);
  setUnsaved(conn, false);
  stopConnection(conn, reason, !unsaved);
  reapConnection(conn);
}

/** Swaps in a fresh document for the reseeded server state; edits the relay never saved are parked. */
function rebuildConnection(conn: YjsConnection) {
  const { parts, seedBase } = conn;
  const { unsaved } = stateOf(conn);
  // Parked either way: a tab closed before the fresh document synced offers them at its next boot.
  const parked = parkEdits({ ...parts, unsaved }, conn.docRef, 'replaced', { notice: !seedBase });
  const pendingRebase = unsaved && seedBase ? { base: seedBase.description, state: Y.encodeStateAsUpdate(parts.yDoc), parked } : undefined;
  setUnsaved(conn, false);
  if (conn.refCount === 0 && !conn.graceTimer && !unsaved) return destroyConnection(conn);
  closeParts(conn);
  // A stored document stays stored: the fresh one is written whole once it synced, over the dropped generation's.
  conn.parts = openParts(conn.docRef, () => conn);
  conn.generation = null;
  // The server holds another generation: a seed of the same description would only be rebuilt again.
  conn.offlineSeed = undefined;
  conn.seedBase = undefined;
  conn.pendingRebase = pendingRebase;
  conn.restoreDescription = unsaved;
  writeState(conn, ({ unsaved, rebuilds, storageFailed }) => ({
    phase: 'syncing',
    unsaved,
    rebuilds: rebuilds + 1,
    storageFailed,
    refusal: null,
    presenceLive: false,
  }));
  if (conn.uploading.size) announceUploads(conn);
  startConnection(conn);
  // Held only to put the description back: it goes after a grace period, synced or not.
  if (conn.refCount === 0 && !conn.graceTimer) startGrace(conn);
}

/** Opens the entity's connection, or holds its open one once more. */
export function acquireConnection(docRef: YjsDocRef, offlineSeed?: YjsConnection['offlineSeed']): YjsConnection {
  const existing = connections.get(docRef.entityId);
  if (existing) {
    retainConnection(existing);
    return existing;
  }

  const conn: YjsConnection = {
    docRef,
    parts: openParts(docRef, () => conn),
    refCount: 1,
    stored: false,
    generation: null,
    uploading: new Set(),
    offlineSeed,
    // Signed out: storage stays, and a hard sign-out lists these edits before it deletes the database.
    unsubscribeUser: userStore.subscribe((state, prev) => {
      if (state.user || !prev.user) return;
      setUnsaved(conn, false);
      stopConnection(conn, 'signed-out');
      reapConnection(conn);
    }),
  };
  connections.set(docRef.entityId, conn);
  loadConnection(conn);
  return conn;
}

/** Uploads a stored document's unsaved edits with no editor; resolves when done or after `resumeWaitMs`. */
export async function resumeConnection(record: YDocRecord): Promise<void> {
  const { entityType, entityId, tenantId, organizationId } = record;
  if (connections.has(entityId)) return;
  const docRef: YjsDocRef = { entityType, entityId, tenantId, organizationId };
  if (!heldToken(docRef)) {
    try {
      await queryClient.query(yjsTokenQueryOptions(docRef));
    } catch (error) {
      // A refusal parks the edits; a network failure retries once back online.
      const refusal = yjsTokenRefusal(error);
      if (!refusal) return console.warn(`[yjs] No token to resume ${entityType}:${entityId}`, error);
      return parkStoredEdits(record, refusal);
    }
  }
  if (connections.has(entityId)) return;
  const conn = acquireConnection(docRef);
  releaseConnection(entityId);

  const done = () => {
    const state = stateOf(conn);
    return connections.get(entityId) !== conn || state.phase === 'ended' || (state.phase !== 'loading' && !state.unsaved);
  };
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(finish, resumeWaitMs);
    const unsubscribe = useConnectionStore.subscribe(() => {
      if (done()) finish();
    });
    if (done()) finish();
  });
}

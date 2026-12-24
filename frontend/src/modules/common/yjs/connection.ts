// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import i18n from 'i18next';
import type { YjsDocKey } from 'shared';
import { yjsFragmentName } from 'shared/documents/yjs-protocol';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import type { TKey } from '~/lib/i18n-locales';
import { toaster } from '~/modules/common/toaster/toaster';
import {
  loadConnection,
  rebase,
  restoreDescription,
  seedOffline,
  seedOrigin,
  setStored,
  startStoring,
} from '~/modules/common/yjs/connection-document';
import {
  adoptSeedId,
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
import { type ServerEndReason, yjsTokenQueryOptions, yjsTokenRejection } from '~/modules/common/yjs/query';
import { bindSocket, heldToken } from '~/modules/common/yjs/socket-transport';
import { storageOrigin } from '~/modules/common/yjs/store-writer';
import { userStore } from '~/modules/user/user-store';
import type { YDocEntry } from '~/query/local-user-db';
import { queryClient } from '~/query/query-client';

// Max wait per background document during boot resume.
const resumeWaitMs = 60_000;

const endMessages: Partial<Record<EndReason, TKey>> = {
  denied: 'error:no_permission_to_edit.text',
  rejected: 'error:sync_failed.text',
  expired: 'error:sync_token_expired.text',
};

function pauseTransports(conn: YjsConnection) {
  clearTimeout(conn.wsDeadline);
  conn.wsDeadline = undefined;
  conn.parts.link.leave();
  setTransport(conn, 'none');
}

// Marks the connection ready and applies any pending post-rebuild rebase or cache restore.
function becomeReady(conn: YjsConnection, transport: 'ws' | 'http') {
  if (!setReady(conn, transport)) return setTransport(conn, transport);
  if (conn.pendingRebase) rebase(conn, conn.pendingRebase);
  if (!conn.restorePending) return;
  conn.restorePending = false;
  restoreDescription(conn);
  reapConnection(conn);
}

// Order matters: presence, transport, storage, settle, then ready (earlier steps may reap the connection).
function socketSynced(conn: YjsConnection, parts: DocParts, synced: boolean) {
  patchFlags(conn, { presenceLive: synced });
  if (!synced) return;
  clearTimeout(conn.wsDeadline);
  conn.wsDeadline = undefined;
  // In-flight HTTP posts still settle; the socket handshake proves the full document.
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
  // Settle in case HTTP finished syncing before `becomeReady` switched transport.
  settleConnection(conn, parts);
}

function armHttpDeadline(conn: YjsConnection, parts: DocParts) {
  if (conn.wsDeadline || transportOf(conn) === 'http' || parts.provider.synced) return;
  conn.wsDeadline = setTimeout(() => {
    conn.wsDeadline = undefined;
    if (isOpen(conn) && !parts.provider.synced && onlineManager.isOnline()) void enterHttp(conn, parts);
  }, wsSyncDeadlineMs);
}

// Creates a document instance bound to both relay WebSocket and HTTP fallback transports.
function openParts(docRef: YjsDocKey, connOf: () => YjsConnection): DocParts {
  const yDoc = new Y.Doc();
  const awareness = new Awareness(yDoc);
  const socket = bindSocket({
    docRef,
    yDoc,
    awareness,
    seedId: () => connOf().seedId,
    adoptSeedId: (seedId) => adoptSeedId(connOf(), seedId),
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
    onRejection: (rejection) => patchFlags(connOf(), { rejection }),
    onExpired: () => stopConnection(connOf(), 'expired'),
  });

  // Settle in a microtask after y-websocket's own update listener sends the frame.
  yDoc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === storageOrigin || origin === seedOrigin) return;
    if (origin === socket.provider) {
      const source = remoteSourceNow();
      parts.writer?.append(update, false, source.type === 'tab' ? { rowId: source.rowId } : undefined);
      return;
    }
    const conn = connOf();
    // Mark stored on any local edit, including unfocused edits like checklist toggles.
    setStored(conn);
    parts.writer?.append(update, true);
    if (transportOf(conn) !== 'ws') parts.link.queue(update);
    setUnsaved(conn, true);
    queueMicrotask(() => settleConnection(conn, parts));
  });

  // `connectIfReady` skips ended connections.
  const unsubscribeOnline = onlineManager.subscribe((isOnline) => {
    const conn = connOf();
    if (!isOnline) {
      socket.provider.disconnect();
      pauseTransports(conn);
      seedOffline(conn);
    } else if (!connectIfReady(conn) && stateOf(conn).phase === 'ready' && !createPending(docRef.entityId)) {
      // Fetch a token for connections opened offline whose editor may already be unmounted.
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

// Permanently stops the connection and switches the editor to read-only.
function stopConnection(conn: YjsConnection, reason: EndReason, warns = true) {
  const state = stateOf(conn);
  if (state.phase === 'ended') return;
  conn.parts.release();
  conn.parts.provider.disconnect();
  pauseTransports(conn);
  setPhase(conn, { phase: 'ended', reason, wasReady: state.phase === 'ready' });
  const message = endMessages[reason];
  if (message && warns) toaster.warning(i18n.t(message));
}

// Parks unsaveable edits (suppressing the plain warning toast when a parked notice is shown).
function endConnection(conn: YjsConnection, reason: ServerEndReason) {
  const { unsaved } = stateOf(conn);
  void parkEdits({ ...conn.parts, unsaved }, conn.docRef, reason);
  setUnsaved(conn, false);
  stopConnection(conn, reason, !unsaved);
  reapConnection(conn);
}

// Rebuilds the document for a reseeded server history and parks unsaved edits.
function rebuildConnection(conn: YjsConnection) {
  const { parts, seedBase } = conn;
  const { unsaved } = stateOf(conn);
  // Park before rebuilding so a tab closed before sync still recovers edits on next boot.
  const parked = parkEdits({ ...parts, unsaved }, conn.docRef, 'replaced', { notice: !seedBase });
  const pendingRebase = unsaved && seedBase ? { base: seedBase.description, state: Y.encodeStateAsUpdate(parts.yDoc), parked } : undefined;
  setUnsaved(conn, false);
  if (conn.refCount === 0 && !conn.graceTimer && !unsaved) return destroyConnection(conn);
  closeParts(conn);
  conn.parts = openParts(conn.docRef, () => conn);
  conn.seedId = null;
  // Clear offline seed so the same description does not trigger another reseed loop.
  conn.offlineSeed = undefined;
  conn.seedBase = undefined;
  conn.pendingRebase = pendingRebase;
  conn.restorePending = unsaved;
  writeState(conn, ({ unsaved, rebuilds, storageFailed }) => ({
    phase: 'syncing',
    unsaved,
    rebuilds: rebuilds + 1,
    storageFailed,
    rejection: null,
    presenceLive: false,
  }));
  if (conn.uploading.size) announceUploads(conn);
  startConnection(conn);
  // Keep an unreferenced rebuild only through the grace period to restore cached description.
  if (conn.refCount === 0 && !conn.graceTimer) startGrace(conn);
}

/** Acquires or increments the reference count on the entity's collaborative connection. */
export function acquireConnection(docRef: YjsDocKey, offlineSeed?: YjsConnection['offlineSeed']): YjsConnection {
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
    seedId: null,
    uploading: new Set(),
    offlineSeed,
    // Keep IndexedDB on soft sign-out; hard sign-out lists pending edits before wiping.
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

/** Uploads a stored document's unsaved edits in the background; resolves on completion or `resumeWaitMs`. */
export async function resumeConnection(entry: YDocEntry): Promise<void> {
  const { entityType, entityId, organizationId } = entry;
  if (connections.has(entityId)) return;
  const docRef: YjsDocKey = { entityType, entityId, organizationId };
  if (!heldToken(docRef)) {
    try {
      await queryClient.query(yjsTokenQueryOptions(docRef));
    } catch (error) {
      // Park edits on rejection; transient network errors retry once back online.
      const rejection = yjsTokenRejection(error);
      if (!rejection) return console.warn(`[yjs] No token to resume ${entityType}:${entityId}`, error);
      return parkStoredEdits(entry, rejection);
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

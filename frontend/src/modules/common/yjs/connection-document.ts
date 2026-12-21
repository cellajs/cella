// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { buildYjsSeed, descriptionOf, rebaseSeedEdits, type YjsSeed } from 'shared/documents/yjs-seed';
import * as Y from 'yjs';
import { patchCollaborativeDescription } from '~/modules/common/description/description-updater';
import {
  adoptSeedId,
  applyRemoteUpdate,
  createPending,
  findConnection,
  handleWriterChange,
  isCurrent,
  type PendingRebase,
  setReady,
  setUnsaved,
  startConnection,
  stateOf,
  transportOf,
  type YjsConnection,
} from '~/modules/common/yjs/connection-state';
import { forgetParked, parkStoredEdits, showParkedNotice } from '~/modules/common/yjs/parked-edits';
import { createYDocWriter, storageOrigin } from '~/modules/common/yjs/store-writer';
import { type LoadedYDoc, loadYDoc, storeLoadTimeoutMs } from '~/modules/common/yjs/stored-docs';
import { onTabMessage, postTabMessage, type TabMessage, yDocKeyString } from '~/modules/common/yjs/tab-channel';
import { getLocalUserDb } from '~/query/local-user-db';

/** Transaction origin for offline seed updates so they are not treated as local edits. */
export const seedOrigin = Symbol('yjs-offline-seed');

/** Loads any stored document before connecting so Step1 includes it; late loads apply after timeout. */
export function loadConnection(conn: YjsConnection) {
  if (!getLocalUserDb()) {
    startConnection(conn);
    return seedOffline(conn);
  }
  const { parts, docRef } = conn;
  const timer = setTimeout(() => {
    if (isCurrent(conn, parts) && stateOf(conn).phase === 'loading') startConnection(conn);
  }, storeLoadTimeoutMs);
  void loadYDoc(docRef)
    .catch((error) => {
      console.warn(`[yjs] Stored document not loaded for ${docRef.entityId}`, error);
      return null;
    })
    .then((stored) => {
      clearTimeout(timer);
      if (!isCurrent(conn, parts)) return;
      const late = stateOf(conn).phase !== 'loading';
      if (stored) applyStored(conn, stored);
      if (!late) startConnection(conn);
      // Wait for load completion before seeding so a slow stored copy is not parked as a mismatched seed id.
      if (!stored) seedOffline(conn);
    });
}

/** Builds a deterministic offline seed matching the server's seed so the next handshake merges as one history. */
export function seedOffline(conn: YjsConnection) {
  const { offlineSeed, docRef } = conn;
  if (!offlineSeed || stateOf(conn).phase !== 'syncing' || conn.seedId !== null) return;
  if ((onlineManager.isOnline() && !offlineSeed.online) || createPending(docRef.entityId)) return;
  let seed: YjsSeed;
  try {
    seed = buildYjsSeed(docRef, offlineSeed.description);
  } catch (error) {
    conn.offlineSeed = undefined;
    return console.warn(`[yjs] No offline seed for ${docRef.entityId}: the description does not convert`, error);
  }
  Y.applyUpdate(conn.parts.yDoc, seed.state, seedOrigin);
  adoptSeedId(conn, seed.seedId);
  conn.seedBase = { description: offlineSeed.description };
  setReady(conn, 'none');
  startStoring(conn, stateOf(conn).unsaved);
  postTabMessage({ type: 'hello', key: yDocKeyString(docRef), seedId: seed.seedId, vector: Y.encodeStateVector(conn.parts.yDoc) });
}

// Parks stored edits if the relay already announced a different seed id.
function applyStored(conn: YjsConnection, stored: LoadedYDoc) {
  const { entry } = stored;
  const { parts } = conn;
  if (!adoptSeedId(conn, entry.seedId)) return parkStoredEdits(entry, 'replaced');
  Y.transact(
    parts.yDoc,
    () => {
      for (const update of stored.updates) Y.applyUpdate(parts.yDoc, update);
    },
    storageOrigin,
  );
  if (entry.seed) conn.seedBase = entry.seed;
  parts.applied.upTo = Math.max(parts.applied.upTo, stored.appliedUpTo);
  conn.stored = true;
  // Set unsaved before ready: `resumeConnection` treats ready without unsaved edits as complete.
  if (entry.unsynced) setUnsaved(conn, true);
  setReady(conn, 'none');
  // Stored rows already exist; no full-document local row is needed.
  startStoring(conn, false);
  // Queue stored updates if HTTP transport is active without them.
  if (entry.unsynced && transportOf(conn) === 'http') parts.link.queue(Y.mergeUpdates(stored.updates));
  postTabMessage({ type: 'hello', key: yDocKeyString(conn.docRef), seedId: entry.seedId, vector: Y.encodeStateVector(parts.yDoc) });
}

export function setStored(conn: YjsConnection) {
  if (conn.stored || stateOf(conn).phase === 'ended') return;
  conn.stored = true;
  startStoring(conn, stateOf(conn).unsaved);
}

/** Starts the IndexedDB writer after sync or load; `unsaved` writes a full local snapshot for prior edits. */
export function startStoring(conn: YjsConnection, unsaved: boolean) {
  const { parts, seedId } = conn;
  const { phase } = stateOf(conn);
  if (!conn.stored || parts.writer || seedId === null || phase === 'ended') return;
  if (phase !== 'ready' && !parts.provider.synced) return;
  const onChange = () => handleWriterChange(conn, writer);
  const writer = createYDocWriter(conn.docRef, parts.yDoc, seedId, { applied: parts.applied, onChange, seed: conn.seedBase, unsaved });
  parts.writer = writer;
}

// Empty Yjs updates are two zero bytes.
const holdsChanges = (update: Uint8Array) => update.byteLength > 2;

// Applies cross-tab updates only for a matching seed id; relayed updates are not rebroadcast or duplicated.
function receiveTabMessage(message: TabMessage) {
  const conn = findConnection(message.key);
  if (!conn || stateOf(conn).phase === 'ended' || conn.seedId !== message.seedId) return;
  if (message.type === 'hello') {
    const missing = Y.encodeStateAsUpdate(conn.parts.yDoc, message.vector);
    if (holdsChanges(missing)) postTabMessage({ type: 'update', key: message.key, seedId: message.seedId, update: missing, rowId: null });
    return;
  }
  if (message.rowId !== null) conn.parts.applied.ids.add(message.rowId);
  applyRemoteUpdate(conn, message.update, { type: 'tab', rowId: message.rowId });
}

onTabMessage(receiveTabMessage);

/** Merges parked offline edits into the reseeded document, or shows the parked notice on conflict. */
export function rebase(conn: YjsConnection, { base, state, parked }: PendingRebase) {
  conn.pendingRebase = undefined;
  const local = new Y.Doc();
  let merged = false;
  try {
    Y.applyUpdate(local, state);
    merged = rebaseSeedEdits(base, local, conn.parts.yDoc);
  } catch (error) {
    console.warn(`[yjs] The offline edits of ${conn.docRef.entityId} did not convert to blocks`, error);
  } finally {
    local.destroy();
  }
  void parked
    .then((entry) => (merged ? forgetParked(entry) : entry && showParkedNotice(entry)))
    .catch((error) => console.error('[yjs] Settling parked offline edits failed:', error));
}

/** Restores the synced document description into query caches over any parked edits. */
export function restoreDescription(conn: YjsConnection) {
  const { entityType, entityId, organizationId } = conn.docRef;
  try {
    patchCollaborativeDescription(entityType, { id: entityId, organizationId, description: null }, descriptionOf(conn.parts.yDoc));
  } catch (error) {
    console.warn(`[yjs] The description of ${entityId} was not put back after its edits were parked`, error);
  }
}

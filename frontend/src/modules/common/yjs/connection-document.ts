// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { buildYjsSeed, descriptionOf, rebaseSeedEdits, type YjsSeed } from 'shared/documents/yjs-seed';
import * as Y from 'yjs';
import { patchCollaborativeDescription } from '~/modules/common/description/description-updater';
import {
  adoptGeneration,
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

/** An offline seed is no edit of this tab; the first snapshot keeps it once the document is stored. */
export const seedOrigin = Symbol('yjs-offline-seed');

/** Connects after the stored document is applied, for the Step1 to carry it; a timed-out load is applied late. */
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
      // Only after the load answered: an earlier seed would park a slow stored copy's edits as another generation.
      if (!stored) seedOffline(conn);
    });
}

/** The server builds the same seed from the same description: the next handshake merges both as one history. */
export function seedOffline(conn: YjsConnection) {
  const { offlineSeed, docRef } = conn;
  if (!offlineSeed || stateOf(conn).phase !== 'syncing' || conn.generation !== null) return;
  if ((onlineManager.isOnline() && !offlineSeed.online) || createPending(docRef.entityId)) return;
  let seed: YjsSeed;
  try {
    seed = buildYjsSeed(docRef, offlineSeed.description);
  } catch (error) {
    conn.offlineSeed = undefined;
    return console.warn(`[yjs] No offline seed for ${docRef.entityId}: the description does not convert`, error);
  }
  Y.applyUpdate(conn.parts.yDoc, seed.state, seedOrigin);
  adoptGeneration(conn, seed.generation);
  conn.seedBase = { description: offlineSeed.description };
  setReady(conn, 'none');
  startStoring(conn, stateOf(conn).unsaved);
  postTabMessage({ type: 'hello', key: yDocKeyString(docRef), generation: seed.generation, vector: Y.encodeStateVector(conn.parts.yDoc) });
}

/** A load after the relay announced another generation holds another history: its unsaved edits are parked. */
function applyStored(conn: YjsConnection, stored: LoadedYDoc) {
  const { record } = stored;
  const { parts } = conn;
  if (!adoptGeneration(conn, record.generation)) return parkStoredEdits(record, 'replaced');
  Y.transact(
    parts.yDoc,
    () => {
      for (const update of stored.updates) Y.applyUpdate(parts.yDoc, update);
    },
    storageOrigin,
  );
  if (record.seed) conn.seedBase = record.seed;
  parts.applied.upTo = Math.max(parts.applied.upTo, stored.appliedUpTo);
  conn.stored = true;
  // Before the phase: `resumeConnection` takes ready without unsaved edits as done.
  if (record.unsynced) setUnsaved(conn, true);
  setReady(conn, 'none');
  // The stored rows exist already: the writer needs no local row of the whole document.
  startStoring(conn, false);
  // The HTTP link's handshake posted the document without the stored edits: they go as an edit.
  if (record.unsynced && transportOf(conn) === 'http') parts.link.queue(Y.mergeUpdates(stored.updates));
  postTabMessage({ type: 'hello', key: yDocKeyString(conn.docRef), generation: record.generation, vector: Y.encodeStateVector(parts.yDoc) });
}

export function markStored(conn: YjsConnection) {
  if (conn.stored || stateOf(conn).phase === 'ended') return;
  conn.stored = true;
  startStoring(conn, stateOf(conn).unsaved);
}

/**
 * Waits for a sync or load: a writer started before the handshake answered would store an empty document.
 * `unsaved` adds a local row of the whole document, for edits made before.
 */
export function startStoring(conn: YjsConnection, unsaved: boolean) {
  const { parts, generation } = conn;
  const { phase } = stateOf(conn);
  if (!conn.stored || parts.writer || generation === null || phase === 'ended') return;
  if (phase !== 'ready' && !parts.provider.synced) return;
  const onChange = () => handleWriterChange(conn, writer);
  const writer = createYDocWriter(conn.docRef, parts.yDoc, generation, { applied: parts.applied, onChange, seed: conn.seedBase, unsaved });
  parts.writer = writer;
}

/** An empty Yjs update is two zero bytes. */
const holdsChanges = (update: Uint8Array) => update.byteLength > 2;

/**
 * Applies only on the same generation: a tab that rebuilt and a tab that did not hold two histories.
 * An update from another tab is never sent on, nor stored again when its tab stored it.
 */
function receiveTabMessage(message: TabMessage) {
  const conn = findConnection(message.key);
  if (!conn || stateOf(conn).phase === 'ended' || conn.generation !== message.generation) return;
  if (message.type === 'hello') {
    const missing = Y.encodeStateAsUpdate(conn.parts.yDoc, message.vector);
    if (holdsChanges(missing)) postTabMessage({ type: 'update', key: message.key, generation: message.generation, update: missing, rowId: null });
    return;
  }
  if (message.rowId !== null) conn.parts.applied.ids.add(message.rowId);
  applyRemoteUpdate(conn, message.update, { type: 'tab', rowId: message.rowId });
}

onTabMessage(receiveTabMessage);

/** Merged edits leave their quiet park; on a conflict with the server's changes, they stay parked with a notice. */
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
    .then((record) => (merged ? forgetParked(record) : record && showParkedNotice(record)))
    .catch((error) => console.error('[yjs] Settling parked offline edits failed:', error));
}

/** Puts the synced document's description in the caches, over parked edits they showed. */
export function restoreDescription(conn: YjsConnection) {
  const { entityType, entityId, organizationId } = conn.docRef;
  try {
    patchCollaborativeDescription(entityType, { id: entityId, organizationId, description: null }, descriptionOf(conn.parts.yDoc));
  } catch (error) {
    console.warn(`[yjs] The description of ${entityId} was not put back after its edits were parked`, error);
  }
}

// review:unreviewed

import { type YjsUploadsClaim, yjsMaxClaimedBlocks, yjsUploadsField } from 'shared/documents/yjs-protocol';
import type * as Y from 'yjs';
import {
  connections,
  isOpen,
  releaseConnection,
  retainConnection,
  stateOf,
  useConnectionStore,
  type YjsConnection,
} from '~/modules/common/yjs/connection-state';
import { firstLineOf, yDocLabel } from '~/modules/common/yjs/ydoc-label';
import { userStore } from '~/modules/user/user-store';

// Timeout waiting for a rebuilt document to become editable before dropping the upload.
const editableWaitMs = 30_000;
// Presence renewal interval so reconnecting peers see updated clocks for active upload claims.
const claimRenewMs = 2_000;

/** Keeps a document connection alive while an upload finishes writing its file block. */
export interface DocumentHold {
  /** Resolves once editable; null if ended, destroyed, or `editableWaitMs` elapses. */
  fragment: () => Promise<Y.XmlFragment | null>;
  /** Current fragment regardless of readiness; null if the connection was destroyed. */
  fragmentNow: () => Y.XmlFragment | null;
  /** False once the connection ended and writes can no longer reach the server. */
  saves: () => boolean;
  /** True when the entity was deleted. */
  deleted: () => boolean;
  /** Display label for upload notices. */
  label: () => string;
  /** Releases the hold and upload claim once the server confirms the written update. */
  release: () => void;
}

export function announceUploads(conn: YjsConnection) {
  const blocks = [...conn.uploading];
  const claim: YjsUploadsClaim | null = blocks.length
    ? {
        by: userStore.getState().user?.id ?? null,
        blocks: blocks.slice(0, yjsMaxClaimedBlocks),
        ...(blocks.length > yjsMaxClaimedBlocks && { more: true }),
      }
    : null;
  conn.parts.awareness.setLocalStateField(yjsUploadsField, claim);
  if (claim && !conn.claimTimer) conn.claimTimer = setInterval(() => announceUploads(conn), claimRenewMs);
  if (!claim) {
    clearInterval(conn.claimTimer);
    conn.claimTimer = undefined;
  }
}

// Ended connections cannot accept holds because writes will never save.
export function holdDocumentConnection(conn: YjsConnection, blockIds: string[]): DocumentHold | null {
  const { entityId, entityType } = conn.docRef;
  if (!isOpen(conn)) return null;
  retainConnection(conn);
  for (const id of blockIds) conn.uploading.add(id);
  announceUploads(conn);
  let released = false;
  return {
    fragment: () => editableFragment(conn),
    fragmentNow: () => (connections.get(entityId) === conn ? conn.parts.fragment : null),
    saves: () => isOpen(conn),
    deleted: () => {
      const state = stateOf(conn);
      return state.phase === 'ended' && state.reason === 'deleted';
    },
    label: () => yDocLabel({ entityId, entityType, firstLine: firstLineOf(conn.parts.fragment) }),
    release: () => {
      if (released) return;
      released = true;
      whenSaved(conn, () => {
        for (const id of blockIds) conn.uploading.delete(id);
        announceUploads(conn);
        if (connections.get(entityId) === conn) releaseConnection(entityId);
      });
    },
  };
}

function editableFragment(conn: YjsConnection): Promise<Y.XmlFragment | null> {
  const readFragment = () => (!isOpen(conn) ? null : stateOf(conn).phase === 'ready' ? conn.parts.fragment : undefined);
  const now = readFragment();
  if (now !== undefined) return Promise.resolve(now);
  return new Promise((resolve) => {
    let unsubscribe = () => {};
    const done = (fragment: Y.XmlFragment | null) => {
      unsubscribe();
      clearTimeout(timer);
      resolve(fragment);
    };
    const timer = setTimeout(() => done(null), editableWaitMs);
    unsubscribe = useConnectionStore.subscribe(() => {
      const next = readFragment();
      if (next !== undefined) done(next);
    });
  });
}

// Wait for persistence before clearing the presence claim because the relay forwards presence immediately.
function whenSaved(conn: YjsConnection, run: () => void) {
  const saved = () => !stateOf(conn).unsaved || !isOpen(conn);
  if (saved()) return run();
  const unsubscribe = useConnectionStore.subscribe(() => {
    if (!saved()) return;
    unsubscribe();
    run();
  });
}

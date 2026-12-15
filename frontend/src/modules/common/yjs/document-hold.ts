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

// How long an ending upload waits for a rebuilt document to sync before its file counts as lost
const editableWaitMs = 30_000;
// A peer that joined or reconnected ignores a presence state at a clock it already holds: the claim repeats this often
const claimRenewMs = 2_000;

/** Keeps the connection open for an upload: its end writes the file into the document, also with no editor left. */
export interface DocumentHold {
  /** Resolves once the document can be edited; null once the connection ended or went, or after `editableWaitMs`. */
  fragment: () => Promise<Y.XmlFragment | null>;
  /** The document as the connection holds it now, ready or not; null once the connection went. */
  fragmentNow: () => Y.XmlFragment | null;
  /** False once the connection ended: nothing written into the document reaches a server. */
  saves: () => boolean;
  /** True once the entity went with its document: nothing is left to open. */
  deleted: () => boolean;
  /** How a toast names the document. */
  label: () => string;
  /** Ends the hold once the server saved what the upload wrote: until then the presence keeps claiming its blocks. */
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

// The relay forwards presence at once but an update only once stored: a claim released with the write arrives first
function whenSaved(conn: YjsConnection, run: () => void) {
  const saved = () => !stateOf(conn).unsaved || !isOpen(conn);
  if (saved()) return run();
  const unsubscribe = useConnectionStore.subscribe(() => {
    if (!saved()) return;
    unsubscribe();
    run();
  });
}

function editableFragment(conn: YjsConnection): Promise<Y.XmlFragment | null> {
  const answer = () => (!isOpen(conn) ? null : stateOf(conn).phase === 'ready' ? conn.parts.fragment : undefined);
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
    unsubscribe = useConnectionStore.subscribe(() => {
      const next = answer();
      if (next !== undefined) done(next);
    });
  });
}

// An ended connection takes no hold: nothing written into it could be saved
export function holdConnection(conn: YjsConnection, blockIds: string[]): DocumentHold | null {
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

// review:unreviewed

import { createExtension, createStore } from '@blocknote/core';
import { yjsMaxClaimedBlocks, yjsUploadsField } from 'shared/documents/yjs-protocol';
import { isRecord } from 'shared/utils/as-record';
import { isUuid } from 'shared/utils/entity-id';
import type { Awareness } from 'y-protocols/awareness';
import { warnBeforeUnload } from '~/hooks/use-before-unload';
import type { AnyBlockNoteEditor, InsertedBlocks } from '~/modules/common/blocknote/types';
import type { DocumentHold } from '~/modules/common/yjs/yjs-connections';
import { userStore } from '~/modules/user/user-store';
import { getFirstName } from '~/utils/get-first-name';
import { blockIdleTakeover } from '~/utils/idle-takeover';

type Fallback = () => InsertedBlocks | undefined;

/** Who uploads a block's file in another editor: `tab` is this tab, `you` this user on another tab or device. */
export interface Uploader {
  by: 'tab' | 'you' | 'colleague';
  /** A colleague's first name; empty otherwise, or when their presence names none. */
  name: string;
}

interface MediaUploadsState {
  /** Blocks whose file uploads from this editor. */
  uploading: ReadonlySet<string>;
  /** The block an open "Add files" dialog inserts at (`addFileBlocks`); null with no dialog open. */
  addAt: string | null;
  /** The pasted content each uploading block came from, which a stored document holds until the file is in. */
  fallbacks: ReadonlyMap<string, Fallback>;
  /** Blocks whose file uploads in another editor, by the claims in the document's presence. */
  elsewhere: ReadonlyMap<string, Uploader>;
  /** Every block presence claimed since the editor mounted. */
  everClaimed: ReadonlySet<string>;
  /** True while presence reaches the editor; a standalone editor's document has no other writer. */
  presenceLive: boolean;
  /** False while a client uploads into more blocks than its presence lists: an unclaimed block may be among them. */
  claimsComplete: boolean;
  /** Set after unmount: an upload the editor started ends in the document `holdDocument` held, or nowhere. */
  unmounted: boolean;
  /** Holds a collaborative document for an upload into these blocks; null for a standalone editor. */
  holdDocument: (blockIds: string[]) => DocumentHold | null;
}

/** This editor's upload state for its media blocks; none of it is stored or synced. */
export const mediaUploadsExtension = createExtension(() => ({
  key: 'mediaUploads' as const,
  store: createStore<MediaUploadsState>({
    uploading: new Set(),
    addAt: null,
    fallbacks: new Map(),
    elsewhere: new Map(),
    everClaimed: new Set(),
    presenceLive: false,
    claimsComplete: true,
    unmounted: false,
    holdDocument: () => null,
  }),
}));

/** Every editor of the custom schema has this store: its media blocks register the extension. */
export const uploadsStore = (editor: AnyBlockNoteEditor) => {
  const extension = editor.getExtension(mediaUploadsExtension);
  if (!extension) throw new Error('The editor has no media uploads extension');
  return extension.store;
};

export const flagUploading = (editor: AnyBlockNoteEditor, blockIds: string[], on: boolean) => {
  uploadsStore(editor).setState((state) => {
    const uploading = new Set(state.uploading);
    for (const id of blockIds) {
      if (on) uploading.add(id);
      else uploading.delete(id);
    }
    return { ...state, uploading };
  });
};

export const isFlaggedUploading = (editor: AnyBlockNoteEditor, blockId: string): boolean => uploadsStore(editor).state.uploading.has(blockId);

/** Opens the upload dialog for files inserted at `blockId`; null closes the dialog. */
export const setAddAt = (editor: AnyBlockNoteEditor, blockId: string | null) => {
  uploadsStore(editor).setState((state) => (state.addAt === blockId ? state : { ...state, addAt: blockId }));
};

/** Sets the fallback blocks of uploading blocks, by their index in `blockIds`; without `fallbackOf` drops them. */
export const setUploadFallbacks = (editor: AnyBlockNoteEditor, blockIds: string[], fallbackOf?: (index: number) => Fallback) => {
  uploadsStore(editor).setState((state) => {
    const next = new Map(state.fallbacks);
    for (const [index, id] of blockIds.entries()) {
      if (fallbackOf) next.set(id, fallbackOf(index));
      else next.delete(id);
    }
    return { ...state, fallbacks: next };
  });
};

/** Uploads end in the editor while it is mounted and through `holdDocument` after it unmounts. */
export const setUploadsDocument = (editor: AnyBlockNoteEditor, document: Pick<MediaUploadsState, 'unmounted' | 'holdDocument'>) => {
  uploadsStore(editor).setState((state) => ({ ...state, ...document }));
};

export const setPresenceLive = (editor: AnyBlockNoteEditor, presenceLive: boolean) => {
  uploadsStore(editor).setState((state) => (state.presenceLive === presenceLive ? state : { ...state, presenceLive }));
};

const sameEntries = (a: ReadonlyMap<string, Uploader>, b: ReadonlyMap<string, Uploader>) =>
  a.size === b.size && [...a].every(([id, { by, name }]) => b.get(id)?.by === by && b.get(id)?.name === name);

// Presence is any client's input: a value without a `blocks` array claims nothing.
const isClaim = (value: unknown): value is Record<string, unknown> & { blocks: unknown[] } => isRecord(value) && Array.isArray(value.blocks);

/** Keeps `elsewhere` in step with the presence claims until the returned function runs. */
export const watchUploadsElsewhere = (editor: AnyBlockNoteEditor, awareness: Awareness) => {
  const read = () => {
    const elsewhere = new Map<string, Uploader>();
    let claimsComplete = true;
    for (const [clientId, state] of awareness.getStates()) {
      const claim: unknown = state?.[yjsUploadsField];
      if (!isClaim(claim)) continue;
      // Only a full list can leave blocks out; trusting `more` on a short list would hide every unfinished upload.
      if (claim.more && claim.blocks.length >= yjsMaxClaimedBlocks) claimsComplete = false;
      const you = !!claim.by && claim.by === userStore.getState().user?.id;
      const name = typeof state.user?.name === 'string' ? (getFirstName(state.user.name) ?? '') : '';
      const uploader: Uploader =
        clientId === awareness.clientID ? { by: 'tab', name: '' } : you ? { by: 'you', name: '' } : { by: 'colleague', name };
      for (const id of claim.blocks) if (typeof id === 'string') elsewhere.set(id, uploader);
    }
    uploadsStore(editor).setState((state) => {
      if (sameEntries(state.elsewhere, elsewhere) && state.claimsComplete === claimsComplete) return state;
      const unseen = [...elsewhere.keys()].filter((id) => !state.everClaimed.has(id));
      const everClaimed = unseen.length ? new Set([...state.everClaimed, ...unseen]) : state.everClaimed;
      return { ...state, elsewhere, claimsComplete, everClaimed };
    });
  };
  read();
  awareness.on('change', read);
  return () => awareness.off('change', read);
};

/** Upload start in ms, from the placeholder's UUID v7 id (first 48 bits); null for any other id. */
export const uploadStartOf = (blockId: string) =>
  isUuid(blockId) && blockId[14] === '7' ? Number.parseInt(blockId.slice(0, 8) + blockId.slice(9, 13), 16) : null;

let runningUploads = 0;

/** While an upload runs, the browser asks before a reload or tab close; the returned function ends the count. */
export const trackUpload = () => {
  if (runningUploads++ === 0) window.addEventListener('beforeunload', warnBeforeUnload);
  const unblockTakeover = blockIdleTakeover();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    unblockTakeover();
    if (--runningUploads === 0) window.removeEventListener('beforeunload', warnBeforeUnload);
  };
};

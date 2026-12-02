import { createExtension, createStore } from '@blocknote/core';
import { appConfig } from 'shared';
import { isUuid } from 'shared/utils/entity-id';
import { getFirstName } from 'shared/utils/get-first-name';
import { type YjsUploadsClaim, yjsMaxClaimedBlocks, yjsUploadsField } from 'shared/utils/yjs-protocol';
import type { Awareness } from 'y-protocols/awareness';
import type { InsertedBlocks } from '~/modules/common/blocknote/helpers/text-file';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';
import type { DocumentHold } from '~/modules/common/yjs/yjs-connections';
import { userStore } from '~/modules/user/user-store';

type Fallback = () => InsertedBlocks | undefined;

/** Who uploads a block's file in another editor: this tab, this user on another tab or device, or a colleague by first name. */
export interface Uploader {
  by: 'tab' | 'you' | 'colleague';
  /** A colleague's first name; empty otherwise, or when their presence names none. */
  name: string;
}

interface MediaUploadsState {
  /** Blocks whose file is uploading from this editor: each shows its file name and a spinner until the upload ends. */
  uploading: ReadonlySet<string>;
  /** While an "Add files" dialog is open, the block its files go in after, or in place of when it is an empty paragraph (`addFileBlocks`). */
  addAt: string | null;
  /** What an uploading block holds in a stored document until its file is in: the pasted content it was made from. */
  fallbacks: ReadonlyMap<string, Fallback>;
  /** Blocks whose file uploads in another editor, as the document's presence claims them. */
  elsewhere: ReadonlyMap<string, Uploader>;
  /** Every block presence claimed since the editor mounted. */
  everClaimed: ReadonlySet<string>;
  /** True while presence reaches the editor; a standalone editor's document has no other writer. */
  presenceLive: boolean;
  /** False while a client uploads into more blocks than its presence lists: a block nobody claims may still be one of them. */
  claimsComplete: boolean;
  /** Set once the editor unmounted: an upload it started then ends in the document `holdDocument` held, or nowhere. */
  unmounted: boolean;
  /** Holds a collaborative document for an upload into these blocks; null for a standalone editor. */
  holdDocument: (blockIds: string[]) => DocumentHold | null;
}

/** What this editor is doing with its media blocks, kept beside the document: none of it is stored or synced. */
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

export const flagUploading = (editor: AnyBlockNoteEditor, blockIds: string[], on: boolean) => {
  editor.getExtension(mediaUploadsExtension)?.store.setState((state) => {
    const uploading = new Set(state.uploading);
    for (const id of blockIds) {
      if (on) uploading.add(id);
      else uploading.delete(id);
    }
    return { ...state, uploading };
  });
};

export const isFlaggedUploading = (editor: AnyBlockNoteEditor, blockId: string): boolean =>
  editor.getExtension(mediaUploadsExtension)?.store.state.uploading.has(blockId) ?? false;

/** Opens the upload dialog for files that go in at `blockId` (`addAt`); null ends it. */
export const setAddAt = (editor: AnyBlockNoteEditor, blockId: string | null) => {
  editor.getExtension(mediaUploadsExtension)?.store.setState((state) => (state.addAt === blockId ? state : { ...state, addAt: blockId }));
};

/** Sets the fallback blocks of uploading blocks, by their index in `blockIds`; without `fallbackOf` drops them. */
export const setUploadFallbacks = (editor: AnyBlockNoteEditor, blockIds: string[], fallbackOf?: (index: number) => Fallback) => {
  editor.getExtension(mediaUploadsExtension)?.store.setState((state) => {
    const next = new Map(state.fallbacks);
    for (const [index, id] of blockIds.entries()) {
      if (fallbackOf) next.set(id, fallbackOf(index));
      else next.delete(id);
    }
    return { ...state, fallbacks: next };
  });
};

/** Where the editor's uploads end: in it while it is mounted, then through `holdDocument`. */
export const setUploadsDocument = (editor: AnyBlockNoteEditor, document: Pick<MediaUploadsState, 'unmounted' | 'holdDocument'>) => {
  editor.getExtension(mediaUploadsExtension)?.store.setState((state) => ({ ...state, ...document }));
};

export const setPresenceLive = (editor: AnyBlockNoteEditor, presenceLive: boolean) => {
  editor.getExtension(mediaUploadsExtension)?.store.setState((state) => (state.presenceLive === presenceLive ? state : { ...state, presenceLive }));
};

const sameEntries = (a: ReadonlyMap<string, Uploader>, b: ReadonlyMap<string, Uploader>) =>
  a.size === b.size && [...a].every(([id, { by, name }]) => b.get(id)?.by === by && b.get(id)?.name === name);

// Presence is any client's input: a claim that is not one names nothing
const isClaim = (value: unknown): value is YjsUploadsClaim =>
  typeof value === 'object' && value !== null && 'blocks' in value && Array.isArray(value.blocks);

/** Keeps `elsewhere` to the blocks the document's presence claims, until the returned stop. */
export const watchUploadsElsewhere = (editor: AnyBlockNoteEditor, awareness: Awareness) => {
  const read = () => {
    const elsewhere = new Map<string, Uploader>();
    let claimsComplete = true;
    for (const [clientId, state] of awareness.getStates()) {
      const claim: unknown = state?.[yjsUploadsField];
      if (!isClaim(claim)) continue;
      // A short list with `more` would hide every unfinished upload: only a full one can have blocks past it
      if (claim.more && claim.blocks.length >= yjsMaxClaimedBlocks) claimsComplete = false;
      const you = !!claim.by && claim.by === userStore.getState().user?.id;
      const name = typeof state.user?.name === 'string' ? (getFirstName(state.user.name) ?? '') : '';
      const uploader: Uploader =
        clientId === awareness.clientID ? { by: 'tab', name: '' } : you ? { by: 'you', name: '' } : { by: 'colleague', name };
      for (const id of claim.blocks) if (typeof id === 'string') elsewhere.set(id, uploader);
    }
    editor.getExtension(mediaUploadsExtension)?.store.setState((state) => {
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

/** When the upload that made a block began: its placeholder took a UUID v7 id, whose first 48 bits are that time in ms; null for any other id. */
export const uploadStartOf = (blockId: string) =>
  isUuid(blockId) && blockId[14] === '7' ? Number.parseInt(blockId.slice(0, 8) + blockId.slice(9, 13), 16) : null;

let runningUploads = 0;

function askBeforeUnload(event: BeforeUnloadEvent) {
  if (appConfig.mode === 'development') return console.info('[uploads] An upload runs: a reload or a closed tab would ask, but not in dev mode.');
  event.preventDefault();
}

/** Counts an upload of this tab until the returned end runs: while one runs, the browser asks before a reload or a closed tab. */
export const trackUpload = () => {
  if (runningUploads++ === 0) window.addEventListener('beforeunload', askBeforeUnload);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    if (--runningUploads === 0) window.removeEventListener('beforeunload', askBeforeUnload);
  };
};

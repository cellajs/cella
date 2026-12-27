// review:unreviewed

import { docToBlocks, insertBlocks } from '@blocknote/core';
import type { editorBlockNoteSchema } from '~/modules/common/blocknote/blocknote-schema';
import {
  applyChanges,
  changeWithinLimit,
  type DocumentChange,
  documentState,
  replaceBlock,
  withinDocumentLimit,
} from '~/modules/common/blocknote/document-guard-extension';
import { editorInnerBlocks } from '~/modules/common/blocknote/helpers/table-cells';
import { type CustomBlock, type CustomBlockNoteEditor, type InsertedBlocks, isMediaBlock } from '~/modules/common/blocknote/types';
import { uploadsStore } from '~/modules/common/blocknote/uploads/media-uploads-extension';

/** The document to store: a waiting block holds its fallback or nothing, never a file that may not arrive. */
export const settledDocument = (editor: CustomBlockNoteEditor): CustomBlock[] => {
  const current = editor.document;
  const waiting = waitingBlocks(editor, current);
  if (waiting.length === 0) return current;
  const { fallbacks } = uploadsStore(editor).state;
  // Applied, never dispatched: the editor's own document stays as it is
  let settled = documentState(editor.prosemirrorState);
  for (const id of waiting) {
    const fallback = fallbacks.get(id)?.();
    settled = (fallback && withinDocumentLimit(settled, [replaceBlock(id, fallback)])) || applyChanges(settled, [replaceBlock(id, [])]);
  }
  return docToBlocks<
    typeof editorBlockNoteSchema.blockSchema,
    typeof editorBlockNoteSchema.inlineContentSchema,
    typeof editorBlockNoteSchema.styleSchema
  >(settled.doc);
};

const waitsForUpload = (uploading: ReadonlySet<string>, block: CustomBlock) => uploading.has(block.id) && isMediaBlock(block) && !block.props.url;

const waitingBlocks = (editor: CustomBlockNoteEditor, blocks: CustomBlock[]) => {
  const { uploading } = uploadsStore(editor).state;
  const waiting: string[] = [];
  const collect = (list: CustomBlock[]) => {
    for (const block of list) {
      if (waitsForUpload(uploading, block)) waiting.push(block.id);
      collect(editorInnerBlocks(block));
    }
  };
  if (uploading.size) collect(blocks);
  return waiting;
};

/** Waiting blocks that `settledDocument` fills with pasted content, in upload order, found without a document walk. */
export const waitingFallbackIds = (editor: CustomBlockNoteEditor): string[] => {
  const { state } = uploadsStore(editor);
  if (!state.fallbacks.size) return [];
  return [...state.uploading].filter((id) => {
    const block = state.fallbacks.has(id) && editor.getBlock(id);
    return !!block && waitsForUpload(state.uploading, block);
  });
};

const outOfHistory =
  (change: DocumentChange): DocumentChange =>
  (tr) => {
    tr.setMeta('addToHistory', false);
    change(tr);
  };

// Out of the history: an undo takes back the text put in, never restoring a block without its file.
export const takeOut = (id: string) => outOfHistory(replaceBlock(id, []));

export const putInFallback = (editor: CustomBlockNoteEditor, id: string, fallback: InsertedBlocks | undefined) =>
  !!fallback && changeWithinLimit(editor, [(tr) => void insertBlocks(tr, fallback, id, 'before'), takeOut(id)]);

/** Replaces each waiting block with its fallback, without a toast; a block with no fallback or past the limit stays. */
export const settleUploads = (editor: CustomBlockNoteEditor) => {
  const { fallbacks } = uploadsStore(editor).state;
  for (const id of waitingBlocks(editor, editor.document)) putInFallback(editor, id, fallbacks.get(id)?.());
};

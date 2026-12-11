// review status:unreviewed

import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

/** Focuses the end of block `blockId`, else of the last block; a missing block is ignored. */
export const focusEditor = (editor: CustomBlockNoteEditor, blockId?: string) => {
  try {
    editor.focus();
    editor.setTextCursorPosition(blockId ?? editor.document[editor.document.length - 1].id, 'end');
  } catch {}
};

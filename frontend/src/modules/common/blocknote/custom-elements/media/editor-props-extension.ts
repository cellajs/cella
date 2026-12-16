// review:unreviewed

import { createExtension, createStore } from '@blocknote/core';
import type { RefContext } from '~/modules/attachment/helpers/resolve-url';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';

interface EditorPropsState {
  /** Where the document's files live, for a file whose attachment row is not cached. */
  files: RefContext;
  /** Tells this document's open text files from another's. */
  documentKey?: string;
  /** True in an editable editor, where a hidden tile could still be selected. */
  editable: boolean;
  /** True while presence reaches the editor; a standalone editor's document has no other writer. */
  presenceLive: boolean;
}

/** The `BlockNote` props its blocks render from; the component writes them, a static render keeps the defaults. */
export const editorPropsExtension = createExtension(() => ({
  key: 'editorProps' as const,
  store: createStore<EditorPropsState>({ files: {}, editable: false, presenceLive: false }),
}));

export const editorPropsStore = (editor: AnyBlockNoteEditor) => {
  const extension = editor.getExtension(editorPropsExtension);
  if (!extension) throw new Error('The editor has no editor props extension');
  return extension.store;
};

// review:unreviewed

import { createExtension } from '@blocknote/core';
import { NodeSelection, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import { ySyncPluginKey, yUndoPluginKey } from 'y-prosemirror';

const pluginKey = new PluginKey('undo-selection');

const isHistoryKey = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) && !event.altKey && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y');

/**
 * Two fixes for Yjs undo. Before a keyboard undo or redo, resets the selection Yjs undo restores: on a removed block, y-prosemirror throws.
 * On each mount of a collaborative editor, subscribes the UndoManager again: a TipTap remount, as an editability change makes, reuses a destroyed manager.
 */
export const undoSelectionExtension = createExtension(({ editor }) => ({
  key: 'undoSelection' as const,
  mount: () => {
    const pmState = editor._tiptapEditor.state;
    const doc = ySyncPluginKey.getState(pmState)?.doc;
    const undoManager = yUndoPluginKey.getState(pmState)?.undoManager;
    if (!doc || !undoManager?.afterTransactionHandler) return;

    // Drop any existing subscription first: re-attaching stays idempotent.
    doc.off('afterTransaction', undoManager.afterTransactionHandler);
    doc.on('afterTransaction', undoManager.afterTransactionHandler);
    // `destroy()` also drops the manager from its own origins, without which an undo fills no redo stack.
    undoManager.trackedOrigins.add(undoManager);
  },
  prosemirrorPlugins: [
    new Plugin({
      key: pluginKey,
      props: {
        // DOM handlers run before every keymap, the undo's included
        handleDOMEvents: {
          keydown: (view, event) => {
            if (!isHistoryKey(event)) return false;
            const { selection, doc } = view.state;
            const tr = view.state.tr.setMeta('addToHistory', false);
            if (selection instanceof NodeSelection) {
              const caret =
                TextSelection.findFrom(doc.resolve(selection.to), 1, true) ?? TextSelection.findFrom(doc.resolve(selection.from), -1, true);
              if (caret) tr.setSelection(caret);
            }
            view.dispatch(tr);
            return false;
          },
        },
      },
    }),
  ],
}));

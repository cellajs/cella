// review status:unreviewed

import { createExtension } from '@blocknote/core';
import { NodeSelection, Plugin, PluginKey, TextSelection } from 'prosemirror-state';

const pluginKey = new PluginKey('undo-selection');

const isHistoryKey = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) && !event.altKey && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y');

/** Before a keyboard undo or redo, resets the selection Yjs undo restores: on a removed block, y-prosemirror throws. */
export const undoSelectionExtension = createExtension(() => ({
  key: 'undoSelection' as const,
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

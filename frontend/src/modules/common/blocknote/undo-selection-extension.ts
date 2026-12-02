import { createExtension } from '@blocknote/core';
import { NodeSelection, Plugin, PluginKey, TextSelection } from 'prosemirror-state';

const pluginKey = new PluginKey('undo-selection');

const isHistoryKey = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) && !event.altKey && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y');

/**
 * Before an undo or redo by key, a caret beside a selected block and a change that resets the selection the Yjs undo
 * restores: one on a block the step removes throws in y-prosemirror, which changes the stored document but not the screen.
 */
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

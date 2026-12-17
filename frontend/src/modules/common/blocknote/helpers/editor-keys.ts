// review:unreviewed

import { SuggestionMenu } from '@blocknote/core/extensions';
import type { KeyboardEvent } from 'react';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import { isComposingKey } from '~/utils/is-composing-key';

const wrappingChars: Record<string, string> = { '[': ']', '{': '}', '(': ')', '`': '`', '"': '"', "'": "'" };

interface EditorKeysOptions {
  editor: CustomBlockNoteEditor;
  onEscape?: () => void;
  onCmdEnter?: () => void;
  /** The caller decides what a commit writes and whether an empty document counts. */
  commit: () => void;
}

/**
 * Wraps a selection in brackets or quotes; Escape and Cmd/Ctrl+Enter commit, and Cmd+Enter never reaches a form. Escape in
 * an open "/", "@" or ":" menu closes the menu alone: the menu shuts from a document listener, after this handler.
 */
export function handleEditorKeys(event: KeyboardEvent, { editor, onEscape, onCmdEnter, commit }: EditorKeysOptions) {
  if (isComposingKey(event.nativeEvent)) return;
  const { metaKey, ctrlKey, key } = event;
  const isEscape = key === 'Escape';
  const isCmdEnter = key === 'Enter' && (metaKey || ctrlKey);

  if (key in wrappingChars) {
    const pmState = editor.prosemirrorState;
    const { from, to } = pmState.selection;

    if (from !== to) {
      event.preventDefault();

      const closing = wrappingChars[key];
      const tr = pmState.tr;
      // Insert closing char first (at `to`) so `from` offset stays valid.
      tr.insertText(closing, to);
      tr.insertText(key, from);
      editor.prosemirrorView.dispatch(tr);
      return;
    }
  }

  if (!isEscape && !isCmdEnter) return;
  if (isEscape && editor.getExtension(SuggestionMenu)?.shown()) return;

  event.preventDefault();
  if (isCmdEnter) event.stopPropagation();

  commit();
  if (isEscape) onEscape?.();
  else onCmdEnter?.();
}

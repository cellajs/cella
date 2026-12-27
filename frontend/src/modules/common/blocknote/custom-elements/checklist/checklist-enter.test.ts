// review:unreviewed

import { BlockNoteEditor } from '@blocknote/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editorBlockNoteSchema } from '~/modules/common/blocknote/blocknote-schema';
import { checklistExtension } from '~/modules/common/blocknote/custom-elements/checklist/checklist-extension';
import { handleChecklistItemEnter } from '~/modules/common/blocknote/custom-elements/checklist/checklist-item-block';

const makeEditor = () => BlockNoteEditor.create({ schema: editorBlockNoteSchema, _headless: true, extensions: [checklistExtension()] });

describe('handleChecklistItemEnter', () => {
  // The handler places the caret in a setTimeout; fake timers keep that DOM work off a torn-down headless editor.
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('splits a non-empty checklist item into two items with distinct block ids', () => {
    const editor = makeEditor();
    editor.replaceBlocks(editor.document, [{ type: 'checklistItem', content: 'hello' }]);
    editor.setTextCursorPosition(editor.document[0], 'end');

    const handled = handleChecklistItemEnter(editor);

    expect(handled).toBe(true);
    const blocks = editor.document;
    expect(blocks).toHaveLength(2);
    expect(blocks[0].type).toBe('checklistItem');
    expect(blocks[1].type).toBe('checklistItem');
    expect(JSON.stringify(blocks[0].content)).toContain('hello');
    expect(JSON.stringify(blocks[1].content)).toBe('[]');
    expect(blocks[1].id).toBeTruthy();
    expect(blocks[1].id).not.toBe(blocks[0].id);
  });
});

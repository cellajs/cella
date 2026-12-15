// review:unreviewed

import { createExtension, getBlockInfoFromSelection } from '@blocknote/core';
import { insertOrUpdateBlockForSlashMenu } from '@blocknote/core/extensions';
import { type BlockTypeSelectItem, createReactBlockSpec, type ReactCustomBlockRenderProps, useExtensionState } from '@blocknote/react';
import i18n from 'i18next';
import { SquareCheckBigIcon } from 'lucide-react';
import { checklistItemConfig } from 'shared/documents/blocknote-schema-configs';
import { checklistExtension } from '~/modules/common/blocknote/custom-elements/checklist/checklist-extension';
import type { AnyBlockNoteEditor, CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

interface ChecklistItemViewProps {
  checked: boolean;
  contentRef: (node: HTMLElement | null) => void;
  /** The editor's checkbox toggles the item; the exported HTML's is read-only. */
  input: { readOnly: true } | { disabled: boolean; onChange: () => void };
}

function ChecklistItemView({ checked, contentRef, input }: ChecklistItemViewProps) {
  return (
    <div className="checklist-item" data-checked={checked}>
      <div contentEditable={false} className="checklist-checkbox-wrapper">
        <input type="checkbox" checked={checked} className="checklist-checkbox" {...input} />
      </div>
      <p className="checklist-content" ref={contentRef} />
    </div>
  );
}

type ChecklistItemRenderProps = ReactCustomBlockRenderProps<typeof checklistItemConfig>;

function ChecklistItemRender({ block, editor, contentRef }: ChecklistItemRenderProps) {
  const { toggles } = useExtensionState(checklistExtension, { editor });
  const isChecked = block.props.checked ?? false;

  const handleToggle = () => {
    if (!toggles) return;
    editor.updateBlock(block, { props: { checked: !isChecked } });
  };

  return <ChecklistItemView checked={isChecked} contentRef={contentRef} input={{ disabled: !toggles, onChange: handleToggle }} />;
}

/** Enter turns an empty item into a paragraph and splits a non-empty item; returns true when handled. */
export const handleChecklistItemEnter = (editor: AnyBlockNoteEditor): boolean => {
  const { blockInfo, selectionEmpty } = editor.transact((tr) => ({
    blockInfo: getBlockInfoFromSelection(tr),
    selectionEmpty: tr.selection.anchor === tr.selection.head,
  }));

  if (!blockInfo.hasContent) return false;
  if (blockInfo.content.node.type.name !== 'checklistItem' || !selectionEmpty) return false;

  if (blockInfo.isContentEmpty) {
    editor.updateBlock(editor.getTextCursorPosition().block, { type: 'paragraph', props: {} });
    return true;
  }

  editor.transact((tr) => {
    tr.deleteSelection();
    const pos = tr.selection.from;
    const info = getBlockInfoFromSelection(tr);
    if (!info.hasContent) return;
    // Empty attrs give the new block default props.
    tr.split(pos, 2, [
      { type: info.block.node.type, attrs: {} },
      { type: info.content.node.type, attrs: {} },
    ]);
  });
  // Deferred until React renders the new block; the hop through `prevBlock` makes the DOM selection follow.
  const { block: newItem, prevBlock } = editor.getTextCursorPosition();
  setTimeout(() => {
    if (prevBlock) editor.setTextCursorPosition(prevBlock, 'end');
    editor.setTextCursorPosition(newItem, 'start');
  }, 0);
  return true;
};

const convertToChecklistItem = (editor: AnyBlockNoteEditor): boolean => {
  const { block } = editor.getTextCursorPosition();
  if (editor.schema.blockSchema[block.type].content !== 'inline') return false;
  editor.updateBlock(block, { type: 'checklistItem', props: {} });
  return true;
};

const checklistShortcutsExtension = createExtension({
  key: 'checklistShortcuts' as const,
  // BlockNote's own `checkListItem` binds the same keys and input rules; running first makes them create this block.
  runsBefore: ['check-list-item-shortcuts'],
  keyboardShortcuts: { Enter: ({ editor }) => handleChecklistItemEnter(editor), 'Mod-Shift-9': ({ editor }) => convertToChecklistItem(editor) },
  inputRules: [
    {
      find: /^\s?\[\s*]\s$/,
      replace: () => ({ type: 'checklistItem' as const, props: {} }),
    },
    {
      find: /^\s?\[[Xx]]\s$/,
      replace: () => ({ type: 'checklistItem' as const, props: { checked: true } }),
    },
  ],
});

export const checklistItemBlock = createReactBlockSpec(
  checklistItemConfig,
  {
    meta: { isolating: false },
    render: ChecklistItemRender,
    toExternalHTML: ({ block, contentRef }) => (
      <ChecklistItemView checked={block.props.checked ?? false} contentRef={contentRef} input={{ readOnly: true }} />
    ),
  },
  [checklistShortcutsExtension],
);

/** The side menu's type-switch entry: BlockNote's own items name only its `checkListItem`. */
export const getChecklistTypeItem = (): BlockTypeSelectItem => ({ name: i18n.t('c:todos'), type: 'checklistItem', icon: SquareCheckBigIcon });

export const getChecklistSlashItem = (editor: CustomBlockNoteEditor) => ({
  title: i18n.t('c:todos'),
  key: 'checklistItem',
  onItemClick: () => {
    insertOrUpdateBlockForSlashMenu(editor, { type: 'checklistItem' as const });
  },
  aliases: ['checklist', 'checkbox', 'todo', 'task', 'check', 'todos'],
  icon: <SquareCheckBigIcon />,
});

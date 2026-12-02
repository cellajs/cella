import type { SlashItem, SlashMenuArrangement } from '~/modules/common/blocknote/custom-slash-menu/slash-menu';
import type { CustomBlockNoteEditor, SlashItemKeys } from '~/modules/common/blocknote/types';

const indexedKeys: SlashItemKeys[] = ['image', 'video', 'file', 'bullet_list', 'numbered_list', 'checklistItem', 'notify'];

/** Arranges the slash menu from the items the editor allows: media and lists on the digit keys, the rest in BlockNote's order. */
export const arrangeSlashItems = (items: SlashItem[], _editor: CustomBlockNoteEditor): SlashMenuArrangement => ({
  indexed: indexedKeys.flatMap((key) => items.filter((item) => item.key === key)),
  rest: items.filter((item) => !indexedKeys.includes(item.key)),
});

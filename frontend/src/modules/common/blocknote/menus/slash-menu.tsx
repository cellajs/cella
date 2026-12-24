// review:unreviewed

import { type DefaultSuggestionItem, filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core/extensions';
import { type DefaultReactSuggestionItem, getDefaultReactSlashMenuItems, SuggestionMenuController, type SuggestionMenuProps } from '@blocknote/react';
import i18n from 'i18next';
import { PaperclipIcon, TableIcon } from 'lucide-react';
import { Fragment } from 'react';
import type { MediaLook } from 'shared/documents/blocknote-schema-configs';
import { objectKeys } from 'shared/utils/object-keys';
import { useEventListener } from '~/hooks/use-event-listener';
import { getChecklistSlashItem } from '~/modules/common/blocknote/custom-elements/checklist/checklist-item-block';
import { getNotifySlashItem } from '~/modules/common/blocknote/custom-elements/notify/notify-block';
import { SuggestionList, SuggestionRow } from '~/modules/common/blocknote/menus/suggestion-list';
import type { CustomBlockNoteEditor, CustomBlockNoteMenuProps, CustomBlockTypes } from '~/modules/common/blocknote/types';
import { setAddAt } from '~/modules/common/blocknote/uploads/media-uploads-extension';
import { Separator } from '~/modules/ui/separator';

type SlashItemKeys = DefaultSuggestionItem['key'] | 'notify' | 'checklistItem';

const headingKeyLevels = {
  heading: 1,
  heading_2: 2,
  heading_3: 3,
  heading_4: 4,
  heading_5: 5,
  heading_6: 6,
} as const satisfies Partial<Record<SlashItemKeys, CustomBlockNoteMenuProps['headingLevels'][number]>>;

const baseBlockNoteTypeToKeys = {
  blockTable: ['table'],
  notify: ['notify'],
  paragraph: ['paragraph'],
  heading: objectKeys(headingKeyLevels),
  quote: ['quote'],
  codeBlock: ['code_block'],
  bulletListItem: ['bullet_list'],
  numberedListItem: ['numbered_list'],
  checklistItem: ['checklistItem'],
  // BlockNote's own check list offers no slash item.
  checkListItem: [],
  // A link pasted on a line of its own makes a card.
  linkCard: [],
  file: ['file'],
  image: ['image'],
  video: ['video'],
  audio: ['audio'],
  toggleListItem: ['toggle_list'],
  divider: ['divider'],
} satisfies Record<CustomBlockTypes, SlashItemKeys[]>;

interface SlashItem extends DefaultReactSuggestionItem {
  key: SlashItemKeys;
  /** The digit key that picks the item, on the list as `/` opens it. */
  digit?: number;
}

/** `indexed` comes first, picked by the digit keys (at most nine), then `rest`. */
interface OrderedSlashItems {
  indexed: SlashItem[];
  rest: SlashItem[];
}

const leadKeys: SlashItemKeys[] = ['checklistItem', 'bullet_list', 'numbered_list', 'code_block', 'notify'];
const mediaKeys: SlashItemKeys[] = ['image', 'video', 'audio', 'file'];
const trailKeys: SlashItemKeys[] = [...objectKeys(headingKeyLevels), 'paragraph', 'table', 'quote', 'divider'];
const lookAliases: Record<MediaLook, string[]> = {
  inline: ['picture', 'photo', 'screenshot'],
  tile: ['attachment', 'tile', 'audio', 'video', 'link'],
};

// BlockNote's own item inserts the inline table, which this schema leaves out; an empty cell gets a paragraph
const emptyRow = { cells: Array.from({ length: 3 }, () => ({ type: 'blockTableCell' as const })) };

const getTableSlashItem = (editor: CustomBlockNoteEditor) => ({
  ...editor.dictionary.slash_menu.table,
  key: 'table' as const,
  icon: <TableIcon />,
  onItemClick: () => {
    const table = insertOrUpdateBlockForSlashMenu(editor, { type: 'blockTable', content: { type: 'blockTableContent', rows: [emptyRow, emptyRow] } });
    // BlockNote selects a block table whole, and typing then goes in its last cell
    if (table.type === 'blockTable') editor.setTextCursorPosition(table.content.rows[0].cells[0].content[0], 'start');
  },
});

/** Opens the upload dialog at the cursor: images only for `inline`, any attachment for `tile`. */
const addItem = (item: SlashItem, editor: CustomBlockNoteEditor, look: MediaLook): SlashItem => ({
  ...item,
  ...(look === 'inline' ? { title: i18n.t('c:inline_image') } : { title: i18n.t('c:attachment', { count: 2 }), icon: <PaperclipIcon /> }),
  aliases: [...new Set([...(item.aliases ?? []), ...lookAliases[look]])],
  onItemClick: () => setAddAt(editor, { blockId: editor.getTextCursorPosition().block.id, look }),
});

/** Lists, code, notify, files and the toggle list go on the digit keys; headings, paragraph, table, quote and divider follow. */
const orderSlashItems = (items: SlashItem[], editor: CustomBlockNoteEditor): OrderedSlashItems => {
  const pick = (keys: SlashItemKeys[]) => keys.flatMap((key) => items.filter((item) => item.key === key));
  const fileItem = items.find((item) => item.key === 'file');
  // An editor that takes no plain file keeps its media kinds apart: an any-file dialog would let other kinds in.
  const files = fileItem
    ? [...pick(['image']).map((item) => addItem(item, editor, 'inline')), addItem(fileItem, editor, 'tile')]
    : pick(['image', 'video', 'audio']);

  // An item no list holds comes last, in BlockNote's order.
  const listedKeys = [...leadKeys, ...mediaKeys, 'toggle_list', ...trailKeys];
  return {
    indexed: [...pick(leadKeys), ...files, ...pick(['toggle_list'])],
    rest: [...pick(trailKeys), ...items.filter((item) => !listedKeys.includes(item.key))],
  };
};

const getSlashMenuItems = (
  editor: CustomBlockNoteEditor,
  allowedTypes: CustomBlockTypes[],
  headingLevels: CustomBlockNoteMenuProps['headingLevels'],
): OrderedSlashItems => {
  const baseItems = [...getDefaultReactSlashMenuItems(editor), getTableSlashItem(editor), getNotifySlashItem(editor), getChecklistSlashItem(editor)];

  const { heading, ...restTypeToKeys } = baseBlockNoteTypeToKeys;
  const allowedTypeToKeys = { ...restTypeToKeys, heading: heading.filter((key) => headingLevels.includes(headingKeyLevels[key])) };
  const allowedKeys: Set<string> = new Set(allowedTypes.flatMap((type) => allowedTypeToKeys[type]));

  const items = baseItems.filter((item): item is SlashItem => 'key' in item && typeof item.key === 'string' && allowedKeys.has(item.key));
  return orderSlashItems(items, editor);
};

export function CustomSlashMenu({ editor, allowedTypes, headingLevels }: CustomBlockNoteMenuProps) {
  const { indexed, rest } = getSlashMenuItems(editor, allowedTypes, headingLevels);
  const numbered = [...indexed.map((item, index) => ({ ...item, digit: index + 1 })), ...rest];

  // Only the list as `/` opens it carries the digits; a typed query filters the unnumbered items.
  return (
    <SuggestionMenuController
      triggerCharacter="/"
      getItems={async (query: string): Promise<SlashItem[]> => (query ? filterSuggestionItems([...indexed, ...rest], query) : numbered)}
      suggestionMenuComponent={SlashMenuList}
    />
  );
}

function SlashMenuList({ items, loadingState, selectedIndex, onItemClick }: SuggestionMenuProps<SlashItem>) {
  const firstUnnumbered = items.findIndex((item) => !item.digit);

  useEventListener(
    'keydown',
    (event) => {
      const item = items.find(({ digit }) => `${digit}` === event.key);
      if (!item) return;
      event.preventDefault();
      onItemClick?.(item);
    },
    { enabled: loadingState === 'loaded' },
  );

  return (
    <SuggestionList>
      {items.map((item, index) => (
        <Fragment key={item.title}>
          {index > 0 && index === firstUnnumbered && <Separator className="my-1" />}
          <SuggestionRow
            index={index}
            icon={item.icon}
            title={item.title}
            hint={item.digit}
            selected={index === selectedIndex}
            onClick={() => onItemClick?.(item)}
          />
        </Fragment>
      ))}
    </SuggestionList>
  );
}

// review:unreviewed

import { type DefaultSuggestionItem, filterSuggestionItems } from '@blocknote/core/extensions';
import { type DefaultReactSuggestionItem, getDefaultReactSlashMenuItems, SuggestionMenuController, type SuggestionMenuProps } from '@blocknote/react';
import { Fragment } from 'react';
import { objectKeys } from 'shared/utils/object-keys';
import { useEventListener } from '~/hooks/use-event-listener';
import { getChecklistSlashItem } from '~/modules/common/blocknote/custom-elements/checklist/checklist-item-block';
import { getNotifySlashItem } from '~/modules/common/blocknote/custom-elements/notify/notify-block';
import { useBlockNoteComponents } from '~/modules/common/blocknote/hooks/use-blocknote-components';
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
  table: ['table'],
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
}

/** `indexed` comes first, picked by the digit keys (at most nine), then `rest`. */
interface OrderedSlashItems {
  indexed: SlashItem[];
  rest: SlashItem[];
}

const mediaKeys: SlashItemKeys[] = ['image', 'video', 'audio', 'file'];
const listKeys: SlashItemKeys[] = ['bullet_list', 'numbered_list', 'checklistItem', 'notify'];
const mediaAliases = ['image', 'picture', 'photo', 'screenshot', 'video', 'audio'];

/** The `file` item as Files: it opens the upload dialog, which takes every kind of file. */
const anyFileItem = (item: SlashItem, editor: CustomBlockNoteEditor): SlashItem => ({
  ...item,
  aliases: [...new Set([...(item.aliases ?? []), ...mediaAliases])],
  onItemClick: () => setAddAt(editor, editor.getTextCursorPosition().block.id),
});

/** Files and lists go on the digit keys, the other items after them in BlockNote's order. */
const orderSlashItems = (items: SlashItem[], editor: CustomBlockNoteEditor): OrderedSlashItems => {
  const pick = (keys: SlashItemKeys[]) => keys.flatMap((key) => items.filter((item) => item.key === key));
  const fileItem = items.find((item) => item.key === 'file');
  // An editor that takes no plain file keeps its media kinds apart: an any-file dialog would let other kinds in.
  const files = fileItem ? [anyFileItem(fileItem, editor)] : pick(['image', 'video', 'audio']);

  return {
    indexed: [...files, ...pick(listKeys)],
    rest: items.filter((item) => !mediaKeys.includes(item.key) && !listKeys.includes(item.key)),
  };
};

const getSlashMenuItems = (
  editor: CustomBlockNoteEditor,
  allowedTypes: CustomBlockTypes[],
  headingLevels: CustomBlockNoteMenuProps['headingLevels'],
): OrderedSlashItems => {
  const baseItems = [...getDefaultReactSlashMenuItems(editor), getNotifySlashItem(editor), getChecklistSlashItem(editor)];

  const { heading, ...restTypeToKeys } = baseBlockNoteTypeToKeys;
  const allowedTypeToKeys = { ...restTypeToKeys, heading: heading.filter((key) => headingLevels.includes(headingKeyLevels[key])) };
  const allowedKeys: Set<string> = new Set(allowedTypes.flatMap((type) => allowedTypeToKeys[type]));

  const items = baseItems
    .filter((item): item is SlashItem => 'key' in item && typeof item.key === 'string' && allowedKeys.has(item.key))
    .map((item) => ({ ...item, size: 'small' as const }));
  return orderSlashItems(items, editor);
};

export function CustomSlashMenu({ editor, allowedTypes, headingLevels }: CustomBlockNoteMenuProps) {
  const { indexed, rest } = getSlashMenuItems(editor, allowedTypes, headingLevels);
  const numbered = [...indexed.map((item, index) => ({ ...item, badge: `${index + 1}` })), ...rest];

  // Only the list as `/` opens it carries the digits; a typed query filters the unnumbered items.
  return (
    <SuggestionMenuController
      triggerCharacter="/"
      getItems={async (query): Promise<DefaultReactSuggestionItem[]> => (query ? filterSuggestionItems([...indexed, ...rest], query) : numbered)}
      suggestionMenuComponent={SlashMenuList}
    />
  );
}

function SlashMenuList({ items, loadingState, selectedIndex, onItemClick }: SuggestionMenuProps<DefaultReactSuggestionItem>) {
  const Components = useBlockNoteComponents();
  const firstUnnumbered = items.findIndex((item) => !item.badge);

  useEventListener(
    'keydown',
    (event) => {
      const item = items.find(({ badge }) => badge === event.key);
      if (!item) return;
      event.preventDefault();
      onItemClick?.(item);
    },
    { enabled: loadingState === 'loaded' },
  );

  return (
    <Components.SuggestionMenu.Root id="bn-suggestion-menu" className="bn-suggestion-menu max-h-[40vh] min-w-56">
      {items.map((item, index) => (
        <Fragment key={item.title}>
          {index > 0 && index === firstUnnumbered && <Separator className="my-1" />}
          <Components.SuggestionMenu.Item
            id={`bn-suggestion-menu-item-${index}`}
            // BlockNote's shadcn theme resets icons without a size-* class in an unlayered rule: only `!` outranks it.
            className="bn-suggestion-menu-item [&_svg]:size-4!"
            item={item}
            isSelected={index === selectedIndex}
            onClick={() => onItemClick?.(item)}
          />
        </Fragment>
      ))}
    </Components.SuggestionMenu.Root>
  );
}

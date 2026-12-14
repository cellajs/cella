// review:unreviewed

import { filterSuggestionItems } from '@blocknote/core/extensions';
import { type DefaultReactSuggestionItem, getDefaultReactSlashMenuItems, SuggestionMenuController, type SuggestionMenuProps } from '@blocknote/react';
import { createContext, use, useEffect, useRef } from 'react';
import { useEventListener } from '~/hooks/use-event-listener';
import { getChecklistSlashItem } from '~/modules/common/blocknote/custom-elements/checklist/checklist-item-block';
import { setAddAt } from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import { getNotifySlashItem } from '~/modules/common/blocknote/custom-elements/notify/notify-block';
import type { CustomBlockNoteEditor, CustomBlockNoteMenuProps, CustomBlockTypes, SlashItemKeys } from '~/modules/common/blocknote/types';
import { Separator } from '~/modules/ui/separator';

const baseBlockNoteTypeToKeys = {
  table: ['table'],
  notify: ['notify'],
  paragraph: ['paragraph'],
  heading: ['heading', 'heading_2', 'heading_3', 'heading_4', 'heading_5', 'heading_6'],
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
  const filteredHeading = heading.filter((key) => {
    const match = key.match(/(?:_)?(\d)$/);
    const level = match ? Number.parseInt(match[1], 10) : 1;
    return headingLevels.some((headingLevel) => headingLevel === level);
  });

  const allowedTypeToKeys = { ...restTypeToKeys, heading: filteredHeading };
  const allowedKeys: Set<string> = new Set(allowedTypes.flatMap((type) => allowedTypeToKeys[type]));

  const items = baseItems.filter((item): item is SlashItem => 'key' in item && typeof item.key === 'string' && allowedKeys.has(item.key));
  return orderSlashItems(items, editor);
};

const SlashMenuCounts = createContext({ itemCount: 0, indexedCount: 0 });

export function CustomSlashMenu({ editor, allowedTypes, headingLevels }: CustomBlockNoteMenuProps) {
  const { indexed, rest } = getSlashMenuItems(editor, allowedTypes, headingLevels);
  const items: DefaultReactSuggestionItem[] = [...indexed, ...rest];

  // An inline component would be a new type per render: React would remount the list and lose its scroll.
  return (
    <SlashMenuCounts value={{ itemCount: items.length, indexedCount: indexed.length }}>
      <SuggestionMenuController
        triggerCharacter="/"
        getItems={async (query) => filterSuggestionItems(items, query)}
        suggestionMenuComponent={SlashMenuList}
      />
    </SlashMenuCounts>
  );
}

function SlashMenuList({ items, loadingState, selectedIndex, onItemClick }: SuggestionMenuProps<DefaultReactSuggestionItem>) {
  const { itemCount, indexedCount } = use(SlashMenuCounts);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);
  const hasDigitShortcuts = items.length === itemCount;

  const handleKeyDown = (event: KeyboardEvent) => {
    const itemIndex = Number.parseInt(event.key, 10) - 1;

    if (!hasDigitShortcuts || Number.isNaN(itemIndex) || itemIndex < 0 || itemIndex >= indexedCount) return;

    const item = items[itemIndex];
    if (!item) return;

    event.preventDefault();
    onItemClick?.(item);
  };

  useEventListener('keydown', handleKeyDown, { enabled: loadingState === 'loaded' });

  // Scroll within the menu container only, never the page.
  useEffect(() => {
    const selectedItem = itemRefs.current[selectedIndex || 0];
    const menuContainer = menuRef.current;
    if (!selectedItem || !menuContainer) return;

    const itemTop = selectedItem.offsetTop;
    const itemBottom = itemTop + selectedItem.offsetHeight;
    const scrollTop = menuContainer.scrollTop;
    const scrollBottom = scrollTop + menuContainer.clientHeight;

    if (itemTop < scrollTop) menuContainer.scrollTop = itemTop;
    else if (itemBottom > scrollBottom) menuContainer.scrollTop = itemBottom - menuContainer.clientHeight;
  }, [selectedIndex]);

  return (
    <div
      // BlockNote's wrapper points the editor's `aria-controls` and `aria-activedescendant` at this id and the option ids.
      id="bn-suggestion-menu"
      className="bg-popover flex max-h-[40vh] flex-col overflow-y-auto rounded-lg border-[0.05rem] p-1 shadow-[0_0.05rem_0.3rem_0_rgb(0_0_0/0.1)]"
      role="listbox"
      ref={menuRef}
    >
      {items.map((item, index) => (
        <div key={item.title}>
          {hasDigitShortcuts && index === indexedCount && <Separator className="my-1" />}
          <button
            ref={(element) => {
              itemRefs.current[index] = element;
            }}
            id={`bn-suggestion-menu-item-${index}`}
            role="option"
            type="button"
            aria-selected={selectedIndex === index}
            // BlockNote's shadcn theme resets icons without a size-* class in an unlayered rule: only `!` outranks it.
            className="hover:bg-accent aria-selected:bg-accent flex h-9 min-w-56 items-center justify-between rounded-sm px-2 [&_svg]:size-4!"
            onClick={() => onItemClick?.(item)}
            tabIndex={-1}
          >
            <span className="mr-2 flex items-center gap-3 text-sm">
              {item.icon}
              {item.title}
            </span>
            {hasDigitShortcuts && index < indexedCount && (
              <span className="text-muted-foreground flex min-w-4 py-0.5 pl-1 text-[0.8rem]">{index + 1}</span>
            )}
          </button>
        </div>
      ))}
    </div>
  );
}

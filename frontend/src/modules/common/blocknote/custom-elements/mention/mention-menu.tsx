// review:unreviewed

import { type DefaultReactSuggestionItem, SuggestionMenuController, type SuggestionMenuProps } from '@blocknote/react';
import { SuggestionList, SuggestionRow } from '~/modules/common/blocknote/menus/suggestion-list';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import type { Member } from '~/modules/memberships/types';

interface MentionMenuItem extends DefaultReactSuggestionItem {
  id: string;
}

const getMentionMenuItems = (members: Member[], editor: CustomBlockNoteEditor, query: string): MentionMenuItem[] => {
  const typed = query.toLowerCase();
  return members
    .filter(({ name }) => name.toLowerCase().includes(typed))
    .map(({ id, name, slug, thumbnailUrl }) => ({
      id,
      title: name,
      onItemClick: () => editor.insertInlineContent([{ type: 'mention', props: { name, id, slug } }]),
      icon: <EntityAvatar entity={{ entityType: 'user', id, name, thumbnailUrl }} className="size-5" />,
    }));
};

/** BlockNote's default list keys its rows by title, and two members can share a name. */
function MentionMenuList({ items, selectedIndex, onItemClick }: SuggestionMenuProps<MentionMenuItem>) {
  return (
    <SuggestionList>
      {items.map((item, index) => (
        <SuggestionRow
          key={item.id}
          index={index}
          icon={item.icon}
          title={item.title}
          selected={index === selectedIndex}
          onClick={() => onItemClick?.(item)}
        />
      ))}
    </SuggestionList>
  );
}

export function MentionMenu({ members, editor }: { members?: Member[]; editor: CustomBlockNoteEditor }) {
  if (!members?.length) return null;
  return (
    <SuggestionMenuController
      triggerCharacter="@"
      getItems={async (query: string) => getMentionMenuItems(members, editor, query)}
      suggestionMenuComponent={MentionMenuList}
      minQueryLength={0}
    />
  );
}

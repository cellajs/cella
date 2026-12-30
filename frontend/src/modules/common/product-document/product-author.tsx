// review:unreviewed

import { EntityAvatar } from '~/modules/common/entity-avatar';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { Button } from '~/modules/ui/button';
import { useOpenUserSheet } from '~/modules/user/use-open-user-sheet';

interface ProductAuthorProps {
  author: { id: string; name: string; thumbnailUrl?: string | null };
}

/** A product card's author at the end of its row, opening the user's sheet while profiles are on. */
export function ProductAuthor({ author }: ProductAuthorProps) {
  const openUserSheet = useOpenUserSheet();

  if (!openUserSheet) {
    return (
      <span className="ml-auto flex min-w-0 items-center gap-2 text-xs">
        <span className="text-foreground truncate">
          <HighlightText text={author.name} />
        </span>
        <EntityAvatar entity={{ ...author, entityType: 'user' }} className="size-6 shrink-0 text-xs" />
      </span>
    );
  }

  return (
    <Button
      variant="ghost"
      size="xs"
      onClick={() => openUserSheet(author.id)}
      // Without the label a screen reader says the name twice: the avatar holds it too, as alt or sr-only text.
      aria-label={author.name}
      className="-mr-2 ml-auto min-w-0 gap-2 font-normal"
    >
      <span className="text-foreground truncate">
        <HighlightText text={author.name} />
      </span>
      <EntityAvatar entity={{ ...author, entityType: 'user' }} className="size-6 shrink-0 text-xs" />
    </Button>
  );
}

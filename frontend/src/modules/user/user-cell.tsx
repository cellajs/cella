import type { UserMinimalBase } from 'sdk';
import { CellLabel } from '~/modules/common/data-table/columns';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { HighlightText, MatchReason } from '~/modules/common/match-highlight/highlight-text';
import { Button } from '~/modules/ui/button';
import { useOpenUserSheet } from '~/modules/user/use-open-user-sheet';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

interface UserCellProps {
  user: UserMinimalBase;
  tabIndex: number;
  compactable?: boolean;
  className?: string;
  /** Drops the sheet link, for layouts that mount no user sheet. */
  readOnly?: boolean;
  /** Below `md`, which hides the email column, a search match in the email shows under the name. */
  email?: string | null;
}

// DataGrid sets `data-is-compact` on its root and merged slots.
const compactUserNameClass = tw('in-data-[is-compact=true]:sr-only');

export function UserCell({ user, tabIndex, compactable, className, readOnly, email }: UserCellProps) {
  const openUserSheet = useOpenUserSheet();

  // A compacted cell hides the name visually: the compact-scoped table tooltip shows it.
  const compactTooltip = compactable && user.name ? { 'data-tooltip': 'compact', 'data-tooltip-content': user.name } : undefined;

  if (readOnly || !openUserSheet) {
    return (
      <div className={cn('flex items-center gap-2', className)} {...compactTooltip}>
        <EntityAvatar entity={user} className="size-8" />
        <span className={cn('min-w-0 text-start', compactable && compactUserNameClass)}>
          <span className="block truncate">
            <HighlightText text={user.name || '-'} />
          </span>
          <MatchReason text={email} shownText={user.name} />
        </span>
      </div>
    );
  }

  return (
    <Button
      variant="cell"
      size="cell"
      className={className}
      tabIndex={tabIndex}
      draggable={false}
      {...compactTooltip}
      onClick={() => openUserSheet(user.id)}
    >
      <EntityAvatar entity={user} className="size-8" />
      <span className={cn('min-w-0 text-start', compactable && compactUserNameClass)}>
        <CellLabel className="block">
          <HighlightText text={user.name || '-'} />
        </CellLabel>
        <MatchReason text={email} shownText={user.name} />
      </span>
    </Button>
  );
}

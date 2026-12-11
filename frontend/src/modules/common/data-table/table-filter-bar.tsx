// review status:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { TableBarContainer } from '~/modules/common/data-table/table-bar-container';
import { StickyBox } from '~/modules/common/sticky-box';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface TableFilterBarProps {
  /** Before the count */
  actions?: ReactNode;
  count?: ReactNode;
  search: ReactNode;
  /** E.g. "3 tasks found", on a line under the filtered row below `lg`; empty leaves the line out. */
  foundCount: string;
  /** The field fills the row and holds the count itself: leave `count` out. */
  wideSearch?: boolean;
  /** At the row's end */
  controls?: ReactNode;
  isFiltered?: boolean;
  onResetFilters: () => void;
  searchVars?: Record<string, unknown>;
  /** Slides the bar back in on a scroll up. */
  sticky?: boolean;
}

/** Below `lg` a narrow search in use or filtering takes the row; a phone pins a filtered row under the page tabs. */
export function TableFilterBar({
  actions,
  count,
  search,
  foundCount,
  wideSearch,
  controls,
  isFiltered,
  onResetFilters,
  searchVars,
  sticky,
}: TableFilterBarProps) {
  const { t } = useTranslation();
  const isPhone = useBreakpointBelow('sm');
  const isCompact = useBreakpointBelow('lg');
  const isPinnedRow = isPhone && !!isFiltered;
  const hasFoundLine = isPinnedRow || (isCompact && !!isFiltered && !wideSearch);

  // Below `lg` the actions and count hide while the search is in use; the found line holds a filtered count.
  const startClass = 'max-lg:group-has-[[data-in-use]]/table-bar:hidden';
  const start = hasFoundLine ? null : actions ? (
    <div className={cn('flex min-w-0 items-center gap-3', startClass)}>
      {actions}
      {count}
    </div>
  ) : (
    // `contents` keeps a hidden or empty count out of the row's gap
    count && <div className={cn('contents', startClass)}>{count}</div>
  );

  const row = (
    <TableBarContainer searchVars={searchVars} pinned={isPinnedRow}>
      {wideSearch ? (
        <>
          <div className="min-w-0 grow">{search}</div>
          {start}
        </>
      ) : (
        <>
          {start}
          <div className="flex min-w-0 grow items-center justify-end gap-2">{search}</div>
        </>
      )}
      {controls}
    </TableBarContainer>
  );

  const foundLine = hasFoundLine && foundCount && (
    <div className="text-muted-foreground flex h-11 items-center gap-1.5 border-b text-sm tabular-nums">
      <span role="status">{foundCount}</span>
      <span aria-hidden>·</span>
      <Button variant="ghost" size="sm" onClick={onResetFilters} className="-ml-1.5 px-1.5">
        {t('c:clear_all')}
      </Button>
    </div>
  );

  // No `StickyBox` on a phone, where the row pins itself once filtered: adding a wrapper would remount the search.
  // `z-30`: above a pinned grid header (z-20) for the field's options, below the page tabs (z-80).
  if (sticky && !isPhone) {
    return (
      <StickyBox hideWhenOutOfView className="bg-background z-30">
        {row}
        {foundLine}
      </StickyBox>
    );
  }

  return (
    <>
      {row}
      {foundLine}
    </>
  );
}

import { useIsFetching } from '@tanstack/react-query';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { SearchChipsField } from '~/modules/common/search-chips/search-chips-field';
import type { SearchChipsFieldProps } from '~/modules/common/search-chips/types';
import { cn } from '~/utils/cn';

type OwnedProps = 'disabled' | 'hideClear' | 'edgeless' | 'compactOnPhone' | 'isCountInField';

export interface TableBarSearchProps extends Omit<SearchChipsFieldProps, OwnedProps> {
  isFiltered: boolean;
  allowOfflineSearch?: boolean;
  /** Fills the bar's row and holds the count at its end. */
  wide?: boolean;
}

/** Below `lg` the field takes the row while in use or filtering, and the line under the bar offers the clear. */
export function TableBarSearch({ isFiltered, allowOfflineSearch, wide, isSearching, resultCount, className, ...props }: TableBarSearchProps) {
  const isCompact = useBreakpointBelow('lg');
  const isOnline = useOnlineManager();
  const isFetching = useIsFetching() > 0;

  return (
    <SearchChipsField
      headingsBeside={wide}
      {...props}
      // From `lg` up the count shows beside the action; a wide field holds it at its end.
      resultCount={wide || isCompact ? resultCount : undefined}
      isCountInField={wide}
      isSearching={isSearching ?? (isFetching && isFiltered)}
      disabled={!isOnline && !allowOfflineSearch}
      hideClear={!wide && isCompact}
      compactOnPhone={!wide}
      edgeless
      className={
        wide
          ? className
          : cn('w-full sm:max-w-56 sm:max-lg:data-in-use:max-w-none lg:max-w-72 xl:max-w-88', isCompact && isFiltered && 'sm:max-w-none', className)
      }
    />
  );
}

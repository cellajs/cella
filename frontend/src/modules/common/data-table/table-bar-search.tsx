import { useIsFetching } from '@tanstack/react-query';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { SearchChipsField } from '~/modules/common/search-chips/search-chips-field';
import type { SearchChipsFieldProps } from '~/modules/common/search-chips/types';
import { cn } from '~/utils/cn';

type OwnedProps = 'isSearching' | 'disabled' | 'hideClear' | 'edgeless' | 'compactOnPhone' | 'isCountInField';

interface TableBarSearchProps extends Omit<SearchChipsFieldProps, OwnedProps> {
  isFiltered: boolean;
  allowOfflineSearch?: boolean;
}

/** Below `lg` the field takes the row while in use or filtering, and the line under the bar offers the clear. */
export function TableBarSearch({ isFiltered, allowOfflineSearch, resultCount, className, ...props }: TableBarSearchProps) {
  const isCompact = useBreakpointBelow('lg');
  const isOnline = useOnlineManager();
  const isFetching = useIsFetching() > 0;

  return (
    <SearchChipsField
      {...props}
      // From `lg` up the count shows beside the action.
      resultCount={isCompact ? resultCount : undefined}
      isSearching={isFetching && isFiltered}
      disabled={!isOnline && !allowOfflineSearch}
      hideClear={isCompact}
      compactOnPhone
      edgeless
      className={cn(
        'w-full sm:max-w-56 sm:max-lg:data-in-use:max-w-none lg:max-w-72 xl:max-w-88',
        isCompact && isFiltered && 'sm:max-w-none',
        className,
      )}
    />
  );
}

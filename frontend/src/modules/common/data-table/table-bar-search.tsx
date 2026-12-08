import { useIsFetching } from '@tanstack/react-query';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { SearchChipsField } from '~/modules/common/search-chips/search-chips-field';
import type { SearchChipsFieldProps } from '~/modules/common/search-chips/types';
import { cn } from '~/utils/cn';

type OwnedProps = 'disabled' | 'hideClear' | 'edgeless' | 'compactOnPhone' | 'isCountInField';

interface TableBarSearchProps extends Omit<SearchChipsFieldProps, OwnedProps> {
  isFiltered: boolean;
  allowOfflineSearch?: boolean;
  /** Fills the bar's row and holds the count at its end. */
  wide?: boolean;
  /** Called on a focus or press in the field, e.g. to start reading the field's options. */
  onOpen?: () => void;
}

/** Below `lg` the field takes the row while in use or filtering, and the line under the bar offers the clear. */
export function TableBarSearch({
  isFiltered,
  allowOfflineSearch,
  wide,
  isSearching,
  onOpen,
  headingsBeside,
  resultCount,
  className,
  ...props
}: TableBarSearchProps) {
  const isCompact = useBreakpointBelow('lg');
  const isOnline = useOnlineManager();
  const isFetching = useIsFetching() > 0;

  return (
    // No box of its own: a focus or press anywhere in the field, closed on a phone too, calls `onOpen`.
    <div className="contents" onFocusCapture={onOpen} onPointerDownCapture={onOpen}>
      <SearchChipsField
        {...props}
        // From `lg` up the count shows beside the action; a wide field holds the count at its end.
        resultCount={wide || isCompact ? resultCount : undefined}
        isCountInField={wide}
        headingsBeside={headingsBeside ?? wide}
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
    </div>
  );
}

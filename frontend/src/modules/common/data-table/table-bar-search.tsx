import { useIsFetching } from '@tanstack/react-query';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { SearchChipsField } from '~/modules/common/search-chips/search-chips-field';
import type { SearchChipsFieldProps } from '~/modules/common/search-chips/types';
import { cn } from '~/utils/cn';

type OwnedProps = 'disabled' | 'hideClear' | 'edgeless' | 'compactOnPhone' | 'isCountInField';

interface TableBarSearchProps extends Omit<SearchChipsFieldProps, OwnedProps> {
  isFiltered: boolean;
  /** Keeps the search open offline, for a list filtered in the client. */
  allowOfflineSearch?: boolean;
  /** Fills the bar's row and holds the count at its end, each filter's heading beside its values. */
  wide?: boolean;
  /** The field took focus or a press: a list the page does not show can start its read for the field's options. */
  onOpen?: () => void;
}

/**
 * The search of a bar that keeps its count beside the action: framed by the bar, as wide as the row's free room up to
 * one width. Below `lg` it rests small and takes the row in use or filtering, the line under the bar clears it, and the
 * typed word's row carries the count. A `wide` field fills the row at every width and holds the count itself.
 */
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
    // A wrapper without a box: a focus or a press anywhere in the field, also the phone's closed one, opens it
    <div className="contents" onFocusCapture={onOpen} onPointerDownCapture={onOpen}>
      <SearchChipsField
        {...props}
        // From `lg` up the count beside the action stays in view; a wide field holds it at its end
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

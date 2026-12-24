// review:unreviewed

import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useOfflineShown } from '~/hooks/use-offline-shown';
import { OfflineNote } from '~/modules/common/offline-note';
import { SearchChipsField } from '~/modules/common/search/search-chips-field';
import type { SearchChipsFieldProps } from '~/modules/common/search/types';
import { cn } from '~/utils/cn';

export interface TableBarSearchProps extends Omit<SearchChipsFieldProps, 'note'> {
  isFiltered: boolean;
  /** For a search that runs on this device: offline its options show no note. */
  allowOfflineSearch?: boolean;
}

/** Below `lg` the field takes the row while in use or filtering, and the line under the bar offers the clear. */
export function TableBarSearch({ isFiltered, allowOfflineSearch, wide, resultCount, className, ...props }: TableBarSearchProps) {
  const { t } = useTranslation();
  const isCompact = useBreakpointBelow('lg');
  const offlineShown = useOfflineShown();

  return (
    <SearchChipsField
      {...props}
      wide={wide}
      // From `lg` up the count shows beside the action; a wide field holds it at its end.
      resultCount={wide || isCompact ? resultCount : undefined}
      note={offlineShown && !allowOfflineSearch ? <OfflineNote>{t('c:offline.search')}</OfflineNote> : undefined}
      className={
        wide
          ? className
          : cn('w-full sm:max-w-56 sm:max-lg:data-in-use:max-w-none lg:max-w-72 xl:max-w-88', isCompact && isFiltered && 'sm:max-w-none', className)
      }
    />
  );
}

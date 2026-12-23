// review:unreviewed

import { GlobeIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { oneValueFilter } from '~/modules/common/search/filter-group';
import type { SearchFilters } from '~/modules/common/search/types';
import { type ShareFields, shareLinksOn, shareStatus } from '~/modules/share/share-status';
import { SharedIcon } from '~/modules/share/share-status-icon';

/** A list query's `select` for the filter's count: the rows whose link opens now. Module-level, so `select` stays stable. */
export const countOpenShares = ({ results }: { results: readonly ShareFields[] }) => results.filter((row) => shareStatus(row) === 'active').length;

interface ShareFilterOptions {
  /** From `countOpenShares` over the list's canonical query. */
  count: number | undefined;
  value: boolean | undefined;
  onChange: (shared: true | undefined) => void;
}

/** The sharing filter of a list search: the rows whose link opens to anyone, offered while one does. */
export function useShareFilter({ count, value, onChange }: ShareFilterOptions): SearchFilters {
  const { t } = useTranslation();

  // A picked filter keeps its option after the last share ends.
  const offered = shareLinksOn && (!!count || !!value);

  const { group, chips } = oneValueFilter({
    key: 'shared',
    label: t('c:sharing'),
    options: offered ? [{ value: 'shared', label: t('c:shared_publicly'), icon: <SharedIcon />, chipIcon: <GlobeIcon />, count: count ?? 0 }] : [],
    value: value ? 'shared' : undefined,
    onChange: (picked) => onChange(picked ? true : undefined),
  });
  return { groups: [group], chips };
}

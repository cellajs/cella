// review:unreviewed

import { ArchiveIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { oneValueFilter } from '~/modules/common/search/filter-group';
import type { SearchFilters } from '~/modules/common/search/types';

interface ArchivedSearchFilterOptions {
  value?: boolean;
  /** Removing the filter writes `undefined`. */
  onChange: (onlyArchived?: true) => void;
}

/** Narrows a channel list to its archived rows, which it leaves out otherwise. */
export function useArchivedSearchFilter({ value, onChange }: ArchivedSearchFilterOptions): SearchFilters {
  const { t } = useTranslation();
  const { group, chips } = oneValueFilter({
    key: 'archived',
    label: t('c:status'),
    options: [{ value: 'archived', label: t('c:archived'), icon: <ArchiveIcon className="size-3.5 shrink-0" />, chipIcon: <ArchiveIcon /> }],
    value: value ? 'archived' : undefined,
    onChange: (picked) => onChange(picked && true),
  });
  return { groups: [{ ...group, isUnlabeled: true }], chips };
}

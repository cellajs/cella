// review:unreviewed

import { Link } from '@tanstack/react-router';
import { ListIcon, TableIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { GenOperationSummary } from 'sdk/docs-types';
import { TableBarShell, tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import type { ColumnState } from '~/modules/common/data-table/types';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { useOperationFilterOptions } from '~/modules/docs/operations/operations-filter';
import type { OperationSearch } from '~/modules/docs/types';
import { SegmentedNav, SegmentedNavItem } from '~/modules/ui/segmented-control';

/** A view switch keeps the search and filter; the sort and the expanded tag stay with their view. */
const carrySearch = ({ q, filter }: OperationSearch) => ({ q, filter });

/** The path alone picks the active view: the current URL can hold search params the links do not carry. */
const activeOptions = { exact: true, includeSearch: false };

function ViewModeToggle() {
  const { t } = useTranslation();

  return (
    <SegmentedNav aria-label={t('c:view_mode')}>
      <TooltipButton toolTipContent={t('c:list_view')}>
        <SegmentedNavItem render={<Link to="/docs/operations" search={carrySearch} activeOptions={activeOptions} />}>
          <ListIcon />
        </SegmentedNavItem>
      </TooltipButton>
      <TooltipButton toolTipContent={t('c:table_view')}>
        <SegmentedNavItem render={<Link to="/docs/operations/table" search={carrySearch} activeOptions={activeOptions} />}>
          <TableIcon />
        </SegmentedNavItem>
      </TooltipButton>
    </SegmentedNav>
  );
}

interface OperationsBarProps {
  /** Unfiltered: the filter counts come from it. */
  operations: GenOperationSummary[];
  total: number;
  search: OperationSearch;
  setSearch: (values: OperationSearch) => void;
  columnState?: ColumnState<GenOperationSummary>;
  sticky?: boolean;
}

export function OperationsBar({ operations, total, search, setSearch, columnState, sticky }: OperationsBarProps) {
  const { t } = useTranslation();
  const barFilters = tableBarFilters({ searchVars: search, setSearch, reset: { q: '', filter: undefined } });
  const filterOptions = useOperationFilterOptions(operations);
  const pickedFilter = filterOptions.find((option) => option.value === search.filter);

  return (
    <TableBarShell
      {...barFilters}
      {...{ total, sticky }}
      viewMenu={columnState}
      searchVars={search}
      resource="c:operation"
      searchName="operationsSearch"
      allowOfflineSearch
      searchFilters={{
        groups: [
          {
            key: 'filter',
            label: t('c:filter_resource', { resource: t('c:operation', { count: 2 }) }),
            options: filterOptions.map((option) => ({ ...option, isSelected: option.value === search.filter })),
            onToggle: (filter) => setSearch({ filter: filter === search.filter ? undefined : filter }),
          },
        ],
        chips: pickedFilter
          ? [
              {
                key: 'filter',
                group: 'filter',
                value: pickedFilter.value,
                label: pickedFilter.label,
                onRemove: () => setSearch({ filter: undefined }),
              },
            ]
          : [],
      }}
      controls={<ViewModeToggle />}
    />
  );
}

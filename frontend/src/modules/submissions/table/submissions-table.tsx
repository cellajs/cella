// review:unreviewed

import { BirdIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Submission } from 'sdk';
import { useSearchParams } from '~/hooks/use-search-params';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { orderBySort } from '~/modules/common/data-table/order-by-sort';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { submissionsListQueryOptions } from '~/modules/submissions/query';
import { submissionsRouteSearchParamsSchema } from '~/modules/submissions/search-params-schemas';
import { SubmissionsTableBar } from '~/modules/submissions/table/submissions-bar';
import { useColumns } from '~/modules/submissions/table/submissions-columns';
import { useInfiniteRows } from '~/query/lists/use-infinite-rows';

export function SubmissionsTable() {
  const { t } = useTranslation();
  const { search, setSearch } = useSearchParams({ schema: submissionsRouteSearchParamsSchema, from: '/_app/system/submissions' });

  const { q, orderBy } = search;

  const columnState = useColumns();
  const { sortColumns, setSortColumns: onSortColumnsChange } = orderBySort(orderBy, setSearch);

  const queryOptions = submissionsListQueryOptions(search);
  const list = useInfiniteRows(queryOptions);
  const filters = tableBarFilters({ searchVars: search, setSearch, reset: { q: '' } });
  const { selected, selectedRowIds, onSelectedRowsChange, clearSelection } = useRowSelection(list.rows, filters.filterKey);

  return (
    <>
      <SubmissionsTableBar queryKey={queryOptions.queryKey} searchVars={search} {...{ selected, columnState, filters, setSearch, clearSelection }} />
      <SearchScope q={q}>
        <DataTable<Submission>
          {...{
            ...list,
            rowKeyGetter: rowKeyById,
            columns: columnState.columns,
            isFiltered: filters.isFiltered,
            onResetFilters: filters.onResetFilters,
            selectedRows: selectedRowIds,
            onSelectedRowsChange,
            sortColumns,
            onSortColumnsChange,
            emptyContent: <ContentPlaceholder icon={BirdIcon} title="c:no_resource_yet" titleOptions={{ resource: t('c:submission_other') }} />,
          }}
        />
      </SearchScope>
    </>
  );
}

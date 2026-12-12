// review status:unreviewed

import { BirdIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Request } from 'sdk';
import { useSearchParams } from '~/hooks/use-search-params';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { useSortColumns } from '~/modules/common/data-table/sort-columns';
import { useInfiniteRows } from '~/modules/common/data-table/use-infinite-rows';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-scope';
import { requestsListQueryOptions } from '~/modules/requests/query';
import { requestsRouteSearchParamsSchema } from '~/modules/requests/search-params-schemas';
import { RequestsTableBar } from '~/modules/requests/table/requests-bar';
import { useColumns } from '~/modules/requests/table/requests-columns';

export function RequestsTable() {
  const { t } = useTranslation();
  const { search, setSearch } = useSearchParams({ schema: requestsRouteSearchParamsSchema, from: '/_app/system/requests' });

  const { q, orderBy } = search;

  const columnState = useColumns();
  const { sortColumns, setSortColumns: onSortColumnsChange } = useSortColumns(orderBy, setSearch);

  const queryOptions = requestsListQueryOptions(search);
  const list = useInfiniteRows(queryOptions);
  const { selected, selectedRowIds, onSelectedRowsChange, clearSelection } = useRowSelection(list.rows);

  return (
    <>
      <RequestsTableBar queryKey={queryOptions.queryKey} searchVars={search} {...{ selected, columnState, setSearch, clearSelection }} />
      <SearchScope q={q}>
        <DataTable<Request>
          {...{
            ...list,
            rowKeyGetter: rowKeyById,
            columns: columnState.columns,
            isFiltered: !!q,
            onResetFilters: () => setSearch({ q: '' }),
            selectedRows: selectedRowIds,
            onSelectedRowsChange,
            sortColumns,
            onSortColumnsChange,
            emptyContent: <ContentPlaceholder icon={BirdIcon} title="c:no_resource_yet" titleOptions={{ resource: t('c:request_other') }} />,
          }}
        />
      </SearchScope>
    </>
  );
}

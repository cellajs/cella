// review:unreviewed

import { useSearchParams } from '~/hooks/use-search-params';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { orderBySort } from '~/modules/common/data-table/order-by-sort';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { useSheetRowId } from '~/modules/common/sheeter/use-sheet-row-id';
import { useUrlSheetValue } from '~/modules/common/sheeter/use-url-sheet';
import { usersListQueryOptions } from '~/modules/user/query';
import { usersSearchSchema } from '~/modules/user/search-params-schemas';
import { UsersTableBar } from '~/modules/user/table/users-bar';
import { userSheetIdPrefix, useUsersColumns } from '~/modules/user/table/users-columns';
import type { BaseUser } from '~/modules/user/types';
import { useInfiniteRows } from '~/query/lists/use-infinite-rows';

export function UsersTable() {
  const { search, setSearch } = useSearchParams({ schema: usersSearchSchema, from: '/_app/system/users' });

  const { q, role, includeAnonymous, orderBy } = search;

  const columnState = useUsersColumns();
  const { sortColumns, setSortColumns: onSortColumnsChange } = orderBySort(orderBy, setSearch);

  const queryOptions = usersListQueryOptions(search);
  const list = useInfiniteRows(queryOptions);
  const filters = tableBarFilters({ searchVars: search, setSearch, reset: { q: '', role: undefined, includeAnonymous: undefined } });
  const selection = useRowSelection(list.rows);
  const openUserId = useUrlSheetValue('userSheetId');
  const editedUserId = useSheetRowId(userSheetIdPrefix);

  return (
    <>
      <UsersTableBar
        queryKey={queryOptions.queryKey}
        searchVars={{ q, role, includeAnonymous, orderBy }}
        {...{ selection, columnState, filters, setSearch }}
      />
      <SearchScope q={q}>
        <DataTable<BaseUser>
          {...{
            ...list,
            resource: 'c:user',
            rowKeyGetter: rowKeyById,
            columns: columnState.columns,
            isFiltered: filters.isFiltered,
            onResetFilters: filters.onResetFilters,
            selection,
            currentRowKey: editedUserId ?? openUserId,
            sortColumns,
            onSortColumnsChange,
          }}
        />
      </SearchScope>
    </>
  );
}

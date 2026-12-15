// review:unreviewed

import { useSearchParams } from '~/hooks/use-search-params';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { orderBySort } from '~/modules/common/data-table/order-by-sort';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { usersListQueryOptions } from '~/modules/user/query';
import { usersSearchSchema } from '~/modules/user/search-params-schemas';
import { UsersTableBar } from '~/modules/user/table/users-bar';
import { useColumns } from '~/modules/user/table/users-columns';
import type { BaseUser } from '~/modules/user/types';
import { useInfiniteRows } from '~/query/lists/use-infinite-rows';

export function UsersTable() {
  const { search, setSearch } = useSearchParams({ schema: usersSearchSchema, from: '/_app/system/users' });

  const { q, role, accounts, orderBy } = search;

  const columnState = useColumns();
  const { sortColumns, setSortColumns: onSortColumnsChange } = orderBySort(orderBy, setSearch);

  const queryOptions = usersListQueryOptions(search);
  const list = useInfiniteRows(queryOptions);
  const { selected, selectedRowIds, onSelectedRowsChange, clearSelection } = useRowSelection(list.rows);

  return (
    <>
      <UsersTableBar
        queryKey={queryOptions.queryKey}
        searchVars={{ q, role, accounts, orderBy }}
        {...{ selected, columnState, setSearch, clearSelection }}
      />
      <SearchScope q={q}>
        <DataTable<BaseUser>
          {...{
            ...list,
            rowKeyGetter: rowKeyById,
            columns: columnState.columns,
            isFiltered: role !== undefined || accounts.length > 0 || !!q,
            onResetFilters: () => setSearch({ q: '', role: undefined, accounts: [] }),
            selectedRows: selectedRowIds,
            onSelectedRowsChange,
            sortColumns,
            onSortColumnsChange,
          }}
        />
      </SearchScope>
    </>
  );
}

// review:unreviewed

import { BuildingIcon } from 'lucide-react';
import type { Tenant } from 'sdk';
import { useSearchParams } from '~/hooks/use-search-params';
import type { CellEdit } from '~/modules/common/data-grid/types';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { orderBySort } from '~/modules/common/data-table/order-by-sort';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { useSheetRowId } from '~/modules/common/sheeter/use-sheet-row-id';
import { tenantsListQueryOptions, useTenantUpdateMutation } from '~/modules/tenants/query';
import { tenantsSearchSchema } from '~/modules/tenants/search-params-schemas';
import { TenantsTableBar } from '~/modules/tenants/table/tenants-bar';
import { tenantSheetIdPrefix, useTenantsColumns } from '~/modules/tenants/table/tenants-columns';
import { useInfiniteRows } from '~/query/lists/use-infinite-rows';

export function TenantsTable() {
  const { search, setSearch } = useSearchParams({ schema: tenantsSearchSchema, from: '/_app/system/tenants' });

  const { q, orderBy } = search;

  const columnState = useTenantsColumns();
  const { sortColumns, setSortColumns: onSortColumnsChange } = orderBySort(orderBy, setSearch);
  const updateTenant = useTenantUpdateMutation();

  const queryOptions = tenantsListQueryOptions(search);
  const list = useInfiniteRows(queryOptions);
  const filters = tableBarFilters({ searchVars: search, setSearch, reset: { q: '', kind: [] } });
  const selection = useRowSelection(list.rows);
  const editingTenantId = useSheetRowId(tenantSheetIdPrefix);

  const onCellEdit = (tenant: Tenant, { columnKey }: CellEdit) =>
    columnKey === 'status' ? updateTenant.mutateAsync({ path: { tenantId: tenant.id }, body: { status: tenant.status } }) : undefined;

  return (
    <>
      <TenantsTableBar queryKey={queryOptions.queryKey} searchVars={search} {...{ selection, columnState, filters, setSearch }} />
      <SearchScope q={q}>
        <DataTable<Tenant>
          {...{
            ...list,
            resource: 'c:tenant',
            rowKeyGetter: rowKeyById,
            onCellEdit,
            columns: columnState.columns,
            isFiltered: filters.isFiltered,
            onResetFilters: filters.onResetFilters,
            selection,
            currentRowKey: editingTenantId,
            sortColumns,
            onSortColumnsChange,
            emptyIcon: BuildingIcon,
          }}
        />
      </SearchScope>
    </>
  );
}

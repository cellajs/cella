// review:unreviewed

import { BuildingIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Tenant } from 'sdk';
import { useSearchParams } from '~/hooks/use-search-params';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import type { CellEdit } from '~/modules/common/data-grid/types';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { orderBySort } from '~/modules/common/data-table/order-by-sort';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { tenantsListQueryOptions, useTenantUpdateMutation } from '~/modules/tenants/query';
import { tenantsRouteSearchParamsSchema } from '~/modules/tenants/search-params-schemas';
import { TenantsTableBar } from '~/modules/tenants/table/tenants-bar';
import { useColumns } from '~/modules/tenants/table/tenants-columns';
import { useInfiniteRows } from '~/query/lists/use-infinite-rows';

export function TenantsTable() {
  const { t } = useTranslation();
  const { search, setSearch } = useSearchParams({ schema: tenantsRouteSearchParamsSchema, from: '/_app/system/tenants' });

  const { q, orderBy } = search;

  const columnState = useColumns();
  const { sortColumns, setSortColumns: onSortColumnsChange } = orderBySort(orderBy, setSearch);
  const updateTenant = useTenantUpdateMutation();

  const queryOptions = tenantsListQueryOptions(search);
  const list = useInfiniteRows(queryOptions);
  const filters = tableBarFilters({ searchVars: search, setSearch, reset: { q: '', kind: [] } });
  const { selected, selectedRowIds, onSelectedRowsChange, clearSelection } = useRowSelection(list.rows, filters.filterKey);

  const onCellEdit = (tenant: Tenant, { columnKey }: CellEdit) => {
    if (columnKey === 'status') updateTenant.mutate({ path: { tenantId: tenant.id }, body: { status: tenant.status } });
  };

  return (
    <>
      <TenantsTableBar queryKey={queryOptions.queryKey} searchVars={search} {...{ selected, columnState, filters, setSearch, clearSelection }} />
      <SearchScope q={q}>
        <DataTable<Tenant>
          {...{
            ...list,
            rowKeyGetter: rowKeyById,
            onCellEdit,
            columns: columnState.columns,
            isFiltered: filters.isFiltered,
            onResetFilters: filters.onResetFilters,
            selectedRows: selectedRowIds,
            onSelectedRowsChange,
            sortColumns,
            onSortColumnsChange,
            emptyContent: <ContentPlaceholder icon={BuildingIcon} title="c:no_resource_yet" titleOptions={{ resource: t('c:tenant_other') }} />,
          }}
        />
      </SearchScope>
    </>
  );
}

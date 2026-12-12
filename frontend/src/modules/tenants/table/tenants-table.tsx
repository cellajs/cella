// review status:unreviewed

import { BuildingIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Tenant } from 'sdk';
import { useSearchParams } from '~/hooks/use-search-params';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import type { RowsChangeData } from '~/modules/common/data-grid';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { useSortColumns } from '~/modules/common/data-table/sort-columns';
import { useInfiniteRows } from '~/modules/common/data-table/use-infinite-rows';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-scope';
import { tenantsListQueryOptions, useTenantUpdateMutation } from '~/modules/tenants/query';
import { tenantsRouteSearchParamsSchema } from '~/modules/tenants/search-params-schemas';
import { TenantsTableBar } from '~/modules/tenants/table/tenants-bar';
import { useColumns } from '~/modules/tenants/table/tenants-columns';

export function TenantsTable() {
  const { t } = useTranslation();
  const { search, setSearch } = useSearchParams({ schema: tenantsRouteSearchParamsSchema, from: '/_app/system/tenants' });

  const { q, kind, orderBy } = search;

  const columnState = useColumns();
  const { sortColumns, setSortColumns: onSortColumnsChange } = useSortColumns(orderBy, setSearch);
  const updateTenant = useTenantUpdateMutation();

  const queryOptions = tenantsListQueryOptions(search);
  const list = useInfiniteRows(queryOptions);
  const { selected, selectedRowIds, onSelectedRowsChange, clearSelection } = useRowSelection(list.rows);

  const onRowsChange = (changedRows: Tenant[], { indexes, column }: RowsChangeData<Tenant>) => {
    if (column.key !== 'status') return;
    for (const index of indexes) {
      const tenant = changedRows[index];
      updateTenant.mutate({ path: { tenantId: tenant.id }, body: { status: tenant.status } });
    }
  };

  return (
    <>
      <TenantsTableBar queryKey={queryOptions.queryKey} searchVars={search} {...{ selected, columnState, setSearch, clearSelection }} />
      <SearchScope q={q}>
        <DataTable<Tenant>
          {...{
            ...list,
            rowKeyGetter: rowKeyById,
            onRowsChange,
            columns: columnState.columns,
            isFiltered: !!q || kind.length > 0,
            onResetFilters: () => setSearch({ q: '', kind: [] }),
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

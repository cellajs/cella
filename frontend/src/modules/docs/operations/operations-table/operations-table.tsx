// review:unreviewed

import { useSuspenseQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { GenOperationSummary } from 'sdk/docs-types';
import { useSearchParams } from '~/hooks/use-search-params';
import type { SortColumn } from '~/modules/common/data-grid/types';
import { DataTable } from '~/modules/common/data-table/data-table';
import { orderBySort } from '~/modules/common/data-table/order-by-sort';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { FocusViewContainer } from '~/modules/common/focus-view';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { ScrollReset } from '~/modules/common/scroll-reset';
import { useSheetRowId } from '~/modules/common/sheeter/use-sheet-row-id';
import { useUIStore } from '~/modules/common/ui-store';
import { DocsPageHeader } from '~/modules/docs/docs-page-header';
import { AccessCellPopover } from '~/modules/docs/operations/access-explanation';
import { operationSheetIdPrefix } from '~/modules/docs/operations/operation-detail';
import { examplesSheetIdPrefix } from '~/modules/docs/operations/operation-examples';
import { OperationsBar } from '~/modules/docs/operations/operations-bar';
import { filterOperations } from '~/modules/docs/operations/operations-filter';
import { useOperationsColumns } from '~/modules/docs/operations/operations-table/operations-columns';
import { infoQueryOptions, operationsQueryOptions } from '~/modules/docs/query';
import { operationsTableRouteSearchParamsSchema } from '~/modules/docs/search-params-schemas';
import { collectTagKinds } from '~/modules/docs/tag-table';

/** `''` for missing or empty values: the comparator pins those last. */
const arrayKey = (values: string[] | undefined): string => (values?.length ? [...values].sort().join(',') : '');

export function OperationsTable() {
  const { t } = useTranslation();
  const focusView = useUIStore((state) => state.focusView);
  const { search, setSearch } = useSearchParams({ schema: operationsTableRouteSearchParamsSchema, from: '/_public/docs/operations_/table' });
  const { q, filter } = search;

  const { sortColumns, setSortColumns } = orderBySort(search.orderBy, setSearch);

  const { data: info } = useSuspenseQuery(infoQueryOptions);
  const extensions = info.extensions.filter((ext) => ext.kind === 'middleware');

  const { data: operations } = useSuspenseQuery(operationsQueryOptions);

  const tagKinds = collectTagKinds(operations);

  const columnState = useOperationsColumns(extensions, tagKinds);
  const openOperationId = useSheetRowId(operationSheetIdPrefix);
  const exampleOfId = useSheetRowId(examplesSheetIdPrefix);

  const filters = tableBarFilters({ searchVars: search, setSearch, reset: { q: '', filter: undefined } });
  const filteredOperations = filterOperations(operations, { q, filter });
  const sortedOperations = sortOperations(filteredOperations, sortColumns);

  return (
    <>
      {/* Outside the focus-view container so focus view hides it along with the rest of the chrome */}
      <div className="container">
        <DocsPageHeader title={t('c:operation', { count: 2 })} />
      </div>

      <ScrollReset>
        <FocusViewContainer>
          <OperationsBar total={filteredOperations.length} search={{ q, filter }} {...{ operations, filters, setSearch, columnState }} />
          <SearchScope q={q}>
            <DataTable<GenOperationSummary>
              resource="c:operation"
              columns={columnState.columns}
              rows={sortedOperations}
              rowKeyGetter={(row) => row.id}
              currentRowKey={exampleOfId ?? openOperationId}
              isFiltered={filters.isFiltered}
              onResetFilters={filters.onResetFilters}
              rowHeight={42}
              resetWidthsKey={focusView ? 'focus' : 'normal'}
              sortColumns={sortColumns}
              onSortColumnsChange={setSortColumns}
            />
            <AccessCellPopover />
          </SearchScope>
        </FocusViewContainer>
      </ScrollReset>
    </>
  );
}

function sortOperations(operations: GenOperationSummary[], sortColumns: SortColumn[]) {
  if (!sortColumns.length) return operations;
  const { columnKey, direction } = sortColumns[0];
  const modifier = direction === 'ASC' ? 1 : -1;
  return [...operations].sort((a, b) => {
    const aValue = getSortValue(a, columnKey);
    const bValue = getSortValue(b, columnKey);
    if (!aValue && !bValue) return 0;
    if (!aValue) return 1;
    if (!bValue) return -1;
    return aValue.localeCompare(bValue) * modifier;
  });
}

function getSortValue(row: GenOperationSummary, columnKey: string): string {
  if (columnKey.startsWith('tag-')) return arrayKey(Object.entries(row.tagsByKind).find(([kind]) => columnKey === `tag-${kind}`)?.[1]);
  if (columnKey in row.extensions) return arrayKey(row.extensions[columnKey]);
  return String(row[columnKey as keyof GenOperationSummary] ?? '');
}

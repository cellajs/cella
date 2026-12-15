// review:unreviewed

import { ServerCrashIcon } from 'lucide-react';
import { type Key, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isNetworkError } from '~/lib/api';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { DataGrid, type DataGridProps } from '~/modules/common/data-grid/data-grid';
import { defaultRenderRow } from '~/modules/common/data-grid/row';
import type { CellEdit, ColumnWidths, RenderRowProps } from '~/modules/common/data-grid/types';
import { GridTooltip } from '~/modules/common/data-table/grid-tooltip';
import { InfiniteLoader } from '~/modules/common/data-table/infinite-loader';
import { NoRows } from '~/modules/common/data-table/no-rows';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useFetchMoreOnDemand } from '~/modules/common/data-table/use-fetch-more-on-demand';
import { toaster } from '~/modules/common/toaster/toaster';
import type { ListPaging } from '~/query/lists/use-infinite-rows';
import { cn } from '~/utils/cn';

const maxSelectableRows = 1000;
const noWidths: ColumnWidths = new Map();
/** Pending rows while the first page loads: about one screen. */
const pendingRowCount = 12;
const noRows: readonly never[] = [];

type ForwardedGridProps<TData> = Pick<
  DataGridProps<TData>,
  | 'aria-label'
  | 'onCellClick'
  | 'isRowSelectionDisabled'
  | 'sortColumns'
  | 'onSortColumnsChange'
  | 'isCompact'
  | 'hideHeader'
  | 'onRowReorder'
  | 'onRowReparent'
  | 'canDropRow'
  | 'renderRowDragPreview'
  | 'treeRow'
  | 'renderRow'
  | 'enableStickyHeader'
  | 'enableDragAutoScroll'
>;

interface DataTableProps<TData> extends ForwardedGridProps<TData> {
  columns: TableColumn<TData>[];
  rows: TData[] | undefined;
  rowKeyGetter: (row: TData) => string;
  onCellEdit?: (row: TData, edit: CellEdit) => void;

  /** The list query's state, for the pending rows, the error and the end marker; absent when the table holds every row. */
  paging?: ListPaging;
  isFiltered?: boolean;
  onResetFilters?: () => void;
  /** Empty state while nothing is filtered. */
  emptyContent?: ReactNode;
  /** A column resize applies only while this key has the value it had at the resize. */
  resetWidthsKey?: string | number | boolean;
  className?: string;
  /** Default true; false renders every row, for a short table inside a page. */
  enableVirtualization?: boolean;

  selectedRows?: Set<string>;
  /** Not called for a selection over `maxSelectableRows`; the table toasts a warning. */
  onSelectedRowsChange?: (selectedRows: Set<string>) => void;

  /** Marks this row `aria-current`, e.g. the row an open sheet shows. */
  currentRowKey?: string | null;

  /** In px, for the rows and the pending rows */
  rowHeight?: number;
}

export const rowKeyById = (row: { id: string }): string => row.id;

/** Wraps DataGrid with the query's pending, error and empty states and infinite scroll. */
export function DataTable<TData>({
  // Destructured to keep them out of `gridProps`.
  columns,
  rows,
  rowKeyGetter,
  onCellEdit,
  paging,
  isFiltered,
  onResetFilters,
  emptyContent,
  resetWidthsKey,
  className,
  enableVirtualization = true,
  selectedRows,
  onSelectedRowsChange,
  currentRowKey,
  renderRow = defaultRenderRow,
  rowHeight = 52,
  ...gridProps
}: DataTableProps<TData>) {
  const { t } = useTranslation();
  const isLoading = !!paging?.isLoading;
  const isFetching = !!paging?.isFetching;
  const error = paging?.error;

  // Only the old and new current row get new props: the other memoized rows skip a render.
  const renderRowWithCurrent = (key: Key, props: RenderRowProps<TData>) =>
    renderRow(key, key === currentRowKey ? { ...props, 'aria-current': true } : props);

  // The grid div remounts after an empty state; held in state, each new element gets the tooltip listeners
  const [gridElement, setGridElement] = useState<HTMLDivElement | null>(null);

  const [widths, setWidths] = useState({ key: resetWidthsKey, map: noWidths });
  const columnWidths = widths.key === resetWidthsKey ? widths.map : noWidths;

  // A virtualized table fetches more when the grid nears its end; others fetch through `InfiniteLoader`.
  const [nearEnd, setNearEnd] = useState(false);
  useFetchMoreOnDemand({ demand: enableVirtualization && nearEnd, paging });

  const handleSelectedRowsChange = (newSelectedRows: Set<string>) => {
    if (!onSelectedRowsChange) return;

    const currentSize = selectedRows?.size ?? 0;
    const newSize = newSelectedRows.size;

    if (newSize > maxSelectableRows) {
      // A jump of more than one row is a "select all" attempt.
      toaster.warning(t(newSize - currentSize > 1 ? 'c:selection_limit_all' : 'c:selection_limit', { max: maxSelectableRows }));
      return;
    }

    onSelectedRowsChange(newSelectedRows);
  };

  const sortKey = JSON.stringify(gridProps.sortColumns);
  const [loaded, setLoaded] = useState({ rows, sortKey });
  if (rows && !isLoading && (loaded.rows !== rows || loaded.sortKey !== sortKey)) setLoaded({ rows, sortKey });

  // A new sort keeps the old rows while loading: pending rows would drop the current cell and keyboard focus.
  const isLoadingRows = isLoading || !rows;
  const keepsRows = isLoadingRows && !error && loaded.sortKey !== sortKey && !!loaded.rows?.length;
  const shownRows = keepsRows ? loaded.rows : rows;

  const frameClass = cn('mb-4 size-full md:mb-8', className);

  // A failed first load has no rows: the pending rows show only while no error is known.
  const isPending = isLoadingRows && !keepsRows && !error;

  if (!isPending && !shownRows?.length) {
    return (
      <div className={frameClass}>
        {error ? (
          <ContentPlaceholder icon={ServerCrashIcon} title="error:request_failed">
            <p className="text-destructive text-sm">{isNetworkError(error) ? t('error:network_error.text') : error.message}</p>
          </ContentPlaceholder>
        ) : (
          <NoRows isFiltered={isFiltered} onResetFilters={onResetFilters} isFetching={isFetching} emptyContent={emptyContent} />
        )}
      </div>
    );
  }

  return (
    <div className={frameClass}>
      <div className="relative grid" ref={setGridElement}>
        <DataGrid
          {...gridProps}
          columns={columns}
          rows={isPending || !shownRows ? noRows : shownRows}
          pendingRows={isPending ? pendingRowCount : undefined}
          rowKeyGetter={rowKeyGetter}
          onCellEdit={onCellEdit}
          rowHeight={rowHeight}
          enableVirtualization={enableVirtualization}
          columnWidths={columnWidths}
          onColumnWidthsChange={(map) => setWidths({ key: resetWidthsKey, map })}
          selectedRows={selectedRows}
          onSelectedRowsChange={handleSelectedRowsChange}
          onNearEndChange={enableVirtualization ? setNearEnd : undefined}
          renderRow={currentRowKey == null ? renderRow : renderRowWithCurrent}
        />
        {paging && !isPending && <InfiniteLoader paging={paging} fetchOnView={!enableVirtualization} />}
      </div>
      <GridTooltip grid={gridElement} />
    </div>
  );
}

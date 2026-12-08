import { ServerCrashIcon } from 'lucide-react';
import { type Key, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isNetworkError } from '~/lib/api';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import {
  type CellRendererProps,
  type ColumnWidths,
  DataGrid,
  type DataGridProps,
  type RenderRowProps,
  type RowsChangeData,
} from '~/modules/common/data-grid';
import { EditStatusContext, useEditStatus } from '~/modules/common/data-grid/cell-renderers';
import { defaultRenderRow } from '~/modules/common/data-grid/row';
import { InfiniteLoader } from '~/modules/common/data-table/infinite-loader';
import { NoRows } from '~/modules/common/data-table/no-rows';
import type { ColumnOrColumnGroup } from '~/modules/common/data-table/types';
import { useFetchMoreOnDemand } from '~/modules/common/data-table/use-fetch-more-on-demand';
import { useTableTooltip } from '~/modules/common/data-table/use-table-tooltip';
import { toaster } from '~/modules/common/toaster/toaster';
import { cn } from '~/utils/cn';

const maxSelectableRows = 1000;
const noWidths: ColumnWidths = new Map();
/** Pending rows while the first page loads: about one screen. */
const pendingRowCount = 12;
const noRows: readonly never[] = [];

type ForwardedGridProps<TData> = Pick<
  DataGridProps<TData>,
  | 'onCellClick'
  | 'isRowSelectionDisabled'
  | 'sortColumns'
  | 'onSortColumnsChange'
  | 'isCompact'
  | 'hideHeader'
  | 'headerRowHeight'
  | 'onRowReorder'
  | 'onRowReparent'
  | 'canDropRow'
  | 'renderRowDragPreview'
  | 'rowClass'
  | 'treeRow'
  | 'enableStickyHeader'
  | 'enableDragAutoScroll'
>;

interface DataTableProps<TData> extends ForwardedGridProps<TData> {
  columns: ColumnOrColumnGroup<TData>[];
  rows: TData[] | undefined;
  rowKeyGetter: (row: TData) => string;
  /** Returning the save's promise shows the edited cells saving in a `RenderEditStatus` until it settles. */
  onRowsChange?: (rows: TData[], data: RowsChangeData<TData>) => unknown;

  hasNextPage?: boolean;
  error?: Error | null;
  isLoading?: boolean;
  isFetching?: boolean;
  isFiltered?: boolean;
  onResetFilters?: () => void;
  /** Empty state while nothing is filtered. */
  NoRowsComponent?: ReactNode;
  fetchMore?: () => Promise<unknown>;
  /** A column resize applies only while this key has the value it had at the resize. */
  resetWidthsKey?: string | number | boolean;
  className?: string;
  hideEndMarker?: boolean;
  enableVirtualization?: boolean;

  selectedRows?: Set<string>;
  /** Not called for a selection over `maxSelectableRows`; the table toasts a warning. */
  onSelectedRowsChange?: (selectedRows: Set<string>) => void;

  renderRow?: (key: Key, props: RenderRowProps<TData, unknown>) => ReactNode;
  renderCell?: (key: Key, props: CellRendererProps<TData, unknown>) => ReactNode;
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
  onRowsChange,
  hasNextPage = false,
  error,
  isLoading,
  isFetching,
  isFiltered,
  onResetFilters,
  NoRowsComponent,
  fetchMore,
  resetWidthsKey,
  className,
  hideEndMarker,
  enableVirtualization,
  selectedRows,
  onSelectedRowsChange,
  renderRow,
  renderCell,
  currentRowKey,
  rowHeight = 52,
  ...gridProps
}: DataTableProps<TData>) {
  const { t } = useTranslation();

  // Only the old and new current row get new props: the other memoized rows skip a render.
  const renderRowWithCurrent = (key: Key, props: RenderRowProps<TData, unknown>) =>
    (renderRow ?? defaultRenderRow)(key, key === currentRowKey ? { ...props, 'aria-current': true } : props);

  // The grid div remounts after an empty state; held in state, each new element gets the tooltip listeners
  const [gridElement, setGridElement] = useState<HTMLDivElement | null>(null);
  useTableTooltip(gridElement);

  const [widths, setWidths] = useState({ key: resetWidthsKey, map: noWidths });
  const columnWidths = widths.key === resetWidthsKey ? widths.map : noWidths;

  // A virtualized table fetches more when the grid nears its end; others fetch through `InfiniteLoader`.
  const [nearEnd, setNearEnd] = useState(false);
  useFetchMoreOnDemand({ demand: !!enableVirtualization && nearEnd, hasNextPage, isFetching: !!isFetching, hasError: !!error, fetchMore });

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

  const edits = useEditStatus(shownRows ?? [], rowKeyGetter, onRowsChange);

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
          <NoRows isFiltered={isFiltered} onResetFilters={onResetFilters} isFetching={isFetching} emptyContent={NoRowsComponent} />
        )}
      </div>
    );
  }

  return (
    <div className={frameClass}>
      <div className="relative grid" ref={setGridElement}>
        <EditStatusContext value={edits.statusOf}>
          <DataGrid
            {...gridProps}
            columns={columns}
            rows={isPending ? noRows : edits.rows}
            pendingRows={isPending ? pendingRowCount : undefined}
            rowKeyGetter={rowKeyGetter}
            onRowsChange={edits.onRowsChange}
            rowHeight={rowHeight}
            enableVirtualization={enableVirtualization}
            columnWidths={columnWidths}
            onColumnWidthsChange={(map) => setWidths({ key: resetWidthsKey, map })}
            selectedRows={selectedRows}
            onSelectedRowsChange={handleSelectedRowsChange}
            onNearEndChange={enableVirtualization ? setNearEnd : undefined}
            renderers={{ renderRow: currentRowKey == null ? renderRow : renderRowWithCurrent, renderCell }}
          />
        </EditStatusContext>
        {!isPending && (hasNextPage || !hideEndMarker) && (
          <InfiniteLoader
            hasNextPage={hasNextPage}
            isFetching={isFetching}
            isFetchMoreError={!!error}
            fetchMore={!enableVirtualization ? fetchMore : undefined}
          />
        )}
      </div>
    </div>
  );
}

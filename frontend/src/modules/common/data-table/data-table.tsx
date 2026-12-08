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
/** Pending rows under the header while the first rows are read: about a screen of them. */
const pendingRowCount = 12;
const noRows: readonly never[] = [];

/** DataGrid props forwarded unchanged through `gridProps`, retaining their source types and docs. */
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

  // Query state, from which DataTable renders the pending rows, the error, the empty state and the infinite scroll
  hasNextPage?: boolean;
  error?: Error | null;
  isLoading?: boolean;
  isFetching?: boolean;
  isFiltered?: boolean;
  /** Clears the search, offered under its empty state. */
  onResetFilters?: () => void;
  /** The empty state while nothing is filtered, usually a ContentPlaceholder. */
  NoRowsComponent?: ReactNode;
  fetchMore?: () => Promise<unknown>;
  /** The last column resize belongs to this value: while another value holds, columns take their default widths. */
  resetWidthsKey?: string | number | boolean;
  className?: string;
  /** Omits the "all loaded" marker below the rows, for a table that is no paginated list. */
  hideEndMarker?: boolean;
  enableVirtualization?: boolean;

  selectedRows?: Set<string>;
  /** Skipped for a change past maxSelectableRows, which toasts a warning. */
  onSelectedRowsChange?: (selectedRows: Set<string>) => void;

  renderRow?: (key: Key, props: RenderRowProps<TData, unknown>) => ReactNode;
  renderCell?: (key: Key, props: CellRendererProps<TData, unknown>) => ReactNode;
  /** The key of the row whose content shows beside the table, as in an open sheet: it is marked `aria-current`. */
  currentRowKey?: string | null;

  /** In px, for the rows and the pending rows */
  rowHeight?: number;
}

export const rowKeyById = (row: { id: string }): string => row.id;

/** Bridges query presentation state and infinite scrolling to the DataGrid engine. */
export function DataTable<TData>({
  // DataTable-owned / transformed props, destructured so they don't leak into `...gridProps`.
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

  // A new key gives new props to the row it leaves and the row it marks alone: the grid's memoized rows skip the rest.
  const renderRowWithCurrent = (key: Key, props: RenderRowProps<TData, unknown>) =>
    (renderRow ?? defaultRenderRow)(key, key === currentRowKey ? { ...props, 'aria-current': true } : props);

  // The grid div remounts after an empty state; held in state, each new element gets the tooltip listeners
  const [gridElement, setGridElement] = useState<HTMLDivElement | null>(null);
  useTableTooltip(gridElement);

  const [widths, setWidths] = useState({ key: resetWidthsKey, map: noWidths });
  const columnWidths = widths.key === resetWidthsKey ? widths.map : noWidths;

  // Virtualized tables use the grid's near-end state; fully rendered tables use InfiniteLoader observation.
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

  // A sort that moves to another query keeps the old rows: pending rows would take the current cell, and keyboard focus with it.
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

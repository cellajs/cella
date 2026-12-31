// review:unreviewed

import { notifyManager } from '@tanstack/react-query';
import { CloudOffIcon } from 'lucide-react';
import { type Key, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { isNetworkError } from '~/lib/api';
import type { TKey } from '~/lib/i18n-locales';
import { ContentPlaceholder, ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { DataGrid, type DataGridProps } from '~/modules/common/data-grid/data-grid';
import { defaultRenderRow } from '~/modules/common/data-grid/row';
import type { CellEdit, ColumnWidths, GridSelection, RenderRowProps } from '~/modules/common/data-grid/types';
import { GridTooltip, GridTooltipContext } from '~/modules/common/data-table/grid-tooltip';
import { InfiniteLoader, pendingEndCount, showsPendingEnd } from '~/modules/common/data-table/infinite-loader';
import { NoRows } from '~/modules/common/data-table/no-rows';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useFetchMoreOnDemand } from '~/modules/common/data-table/use-fetch-more-on-demand';
import type { IconComponent } from '~/modules/common/icons/types';
import { useLastShape } from '~/modules/common/last-shape-store';
import { LoadingStatus } from '~/modules/common/loading-status';
import { toaster } from '~/modules/common/toaster/toaster';
import type { ListPaging } from '~/query/lists/use-infinite-rows';
import { cn } from '~/utils/cn';

const maxSelectableRows = 1000;
const noWidths: ColumnWidths = new Map();
/** Pending rows while the first page loads: about one screen at most, and few on a first visit to a short table inside a page. */
const maxPendingRows = 12;
const shortPendingRows = 3;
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
  /** What a row is: it names the table for screen readers, unless `aria-label` does, and its empty states. */
  resource: TKey;
  columns: TableColumn<TData>[];
  rows: TData[] | undefined;
  rowKeyGetter: (row: TData) => string;
  /** A returned promise keeps the edited row in sight until it settles; an optimistic write returns nothing. */
  onCellEdit?: (row: TData, edit: CellEdit) => unknown;

  /** The list query's state, for the pending rows, the error and the end marker; absent when the table holds every row. */
  paging?: ListPaging;
  isFiltered?: boolean;
  onResetFilters?: () => void;
  /** For a list that filters on this device: under the no-results title while the app shows it is offline. */
  offlineNoResultsText?: TKey;
  /** The icon of "No <resource> yet", for a list that never held a row. */
  emptyIcon?: IconComponent;
  /** Shown for an unfiltered empty list in place of "No <resource> yet". */
  emptyContent?: ReactNode;
  /** A column resize applies only while this key has the value it had at the resize. */
  resetWidthsKey?: string | number | boolean;
  className?: string;
  /** Default true; false renders every row, for a short table inside a page. */
  enableVirtualization?: boolean;

  /** Its `onChange` is not called for a selection over `maxSelectableRows`; the table toasts a warning. */
  selection?: GridSelection;

  /** Marks this row `aria-current`, e.g. the row an open sheet shows. */
  currentRowKey?: string | null;

  /** In px, for the rows and the pending rows */
  rowHeight?: number;
}

export const rowKeyById = (row: { id: string }): string => row.id;

/** Wraps DataGrid with the query's pending, error and empty states and infinite scroll. */
export function DataTable<TData>({
  // Destructured to keep them out of `gridProps`.
  resource,
  columns,
  rows,
  rowKeyGetter,
  onCellEdit,
  paging,
  isFiltered,
  onResetFilters,
  offlineNoResultsText,
  emptyIcon,
  emptyContent,
  resetWidthsKey,
  className,
  enableVirtualization = true,
  selection,
  currentRowKey,
  renderRow = defaultRenderRow,
  rowHeight = 52,
  ...gridProps
}: DataTableProps<TData>) {
  const { t } = useTranslation();
  const isLoading = !!paging?.isLoading;
  const error = paging?.error;
  const isOnline = useOnlineManager();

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

  const cappedSelection = selection && {
    rowKeys: selection.rowKeys,
    onChange: (rowKeys: Set<string>) => {
      if (rowKeys.size <= maxSelectableRows) {
        selection.onChange(rowKeys);
        return;
      }
      // A jump of more than one row is a "select all" attempt.
      toaster.warning(t(rowKeys.size - selection.rowKeys.size > 1 ? 'c:selection_limit_all' : 'c:selection_limit', { max: maxSelectableRows }));
    },
  };

  const [loadedRows, setLoadedRows] = useState(rows);
  if (rows && !isLoading && loadedRows !== rows) setLoadedRows(rows);

  // A new search, filter or sort keeps the last rows until its response: pending rows would drop the current cell and keyboard focus.
  const isLoadingRows = isLoading || !rows;
  const keepsRows = isLoadingRows && !error && !!loadedRows?.length;
  const editedRows = useRowsBeingSaved<TData>(rowKeyGetter);
  const shownRows = editedRows.over(keepsRows ? loadedRows : rows);
  const showsLastSearch = keepsRows || !!paging?.isNewSearch;

  const frameClass = cn('mb-4 size-full md:mb-8', className);

  // The first frame of a repeat visit has as many rows as the list last had: what stands below it keeps its place
  const isWholeList = !!paging && !!rows && !isLoading && !isFiltered && !paging.isNewSearch;
  const lastRowCount = useLastShape(
    `rows:${resource}:${window.location.pathname}`,
    z.number(),
    isWholeList ? Math.min(rows.length, maxPendingRows) : undefined,
  );
  const firstRows = lastRowCount === undefined ? (enableVirtualization ? maxPendingRows : shortPendingRows) : Math.max(lastRowCount, 1);

  // A failed first load has no rows: the pending rows show only while no error is known. A new search after no results waits with them too.
  const isPending = !error && (isLoadingRows ? !keepsRows : !!paging?.isNewSearch && !rows.length);

  if (!isPending && !shownRows?.length) {
    return (
      <div className={frameClass}>
        {error && isFiltered && !isOnline && isNetworkError(error) ? (
          // The search runs again on reconnect: `refetchOnReconnect` refetches a query that holds no rows
          <ContentPlaceholder icon={CloudOffIcon} title="c:offline.search" description="c:offline.search.text" />
        ) : error ? (
          <ErrorPlaceholder error={error} onRetry={paging?.retry} />
        ) : (
          <NoRows {...{ resource, isFiltered, onResetFilters, offlineNoResultsText, emptyIcon, emptyContent }} />
        )}
      </div>
    );
  }

  const endRows = paging && showsPendingEnd(paging, isOnline) ? pendingEndCount : 0;

  return (
    <div className={frameClass}>
      {isPending && <LoadingStatus />}
      <div
        ref={setGridElement}
        aria-busy={showsLastSearch || undefined}
        // The rows alone dim: the column heads take the next sort meanwhile
        className={cn('relative grid transition-[--dg-rows-opacity]', showsLastSearch && 'delay-150 [--dg-rows-opacity:0.5]')}
      >
        <GridTooltipContext value>
          <DataGrid
            aria-label={t(resource, { count: 2 })}
            {...gridProps}
            columns={columns}
            rows={isPending || !shownRows ? noRows : shownRows}
            pendingRows={isPending ? firstRows : endRows}
            rowKeyGetter={rowKeyGetter}
            onCellEdit={onCellEdit && ((row, edit) => editedRows.keep(row, onCellEdit(row, edit)))}
            rowHeight={rowHeight}
            enableVirtualization={enableVirtualization}
            columnWidths={columnWidths}
            onColumnWidthsChange={(map) => setWidths({ key: resetWidthsKey, map })}
            selection={cappedSelection}
            onNearEndChange={enableVirtualization ? setNearEnd : undefined}
            renderRow={currentRowKey == null ? renderRow : renderRowWithCurrent}
          />
        </GridTooltipContext>
        {paging && !isPending && <InfiniteLoader paging={paging} fetchOnView={!enableVirtualization} hidePending />}
      </div>
      <GridTooltip grid={gridElement} />
    </div>
  );
}

/** Rows edited in place whose save has not settled: they show over the list's own rows. */
function useRowsBeingSaved<TData>(rowKeyGetter: (row: TData) => string) {
  const [edited, setEdited] = useState<ReadonlyMap<string, TData>>(new Map());

  const keep = (row: TData, save: unknown) => {
    if (!(save instanceof Promise)) return;
    const key = rowKeyGetter(row);
    setEdited((current) => new Map(current).set(key, row));
    // After the cache has told its readers: dropped earlier, the old value would show for a frame
    const drop = () =>
      notifyManager.schedule(() =>
        setEdited((current) => {
          // A later edit of the row waits for its own save
          if (current.get(key) !== row) return current;
          const next = new Map(current);
          next.delete(key);
          return next;
        }),
      );
    // The mutation reports its own failure
    save.then(drop, drop);
  };

  const over = (rows: TData[] | undefined) => (edited.size ? rows?.map((row) => edited.get(rowKeyGetter(row)) ?? row) : rows);

  return { keep, over };
}

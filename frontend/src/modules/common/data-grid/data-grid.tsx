// review:unreviewed

import type { ClipboardEvent, ComponentProps, Key, KeyboardEvent, ReactNode } from 'react';
import '~/modules/common/data-grid/style/data-grid.css';
import { useCurrentBreakpoint } from '~/hooks/use-breakpoints';
import { useLatestCallback } from '~/hooks/use-latest-ref';
import { HeaderCheckboxContext, useRowCheckboxes } from '~/modules/common/data-grid/checkbox-column';
import { EditCell } from '~/modules/common/data-grid/edit-cell';
import { HeaderRow } from '~/modules/common/data-grid/header-row';
import { headerRowIdx, useActiveCell } from '~/modules/common/data-grid/hooks/use-active-cell';
import { useCalculatedColumns } from '~/modules/common/data-grid/hooks/use-calculated-columns';
import { useColumnWidths } from '~/modules/common/data-grid/hooks/use-column-widths';
import { useDragAutoScroll } from '~/modules/common/data-grid/hooks/use-drag-auto-scroll';
import { useGridDimensions } from '~/modules/common/data-grid/hooks/use-grid-dimensions';
import { useNearEnd } from '~/modules/common/data-grid/hooks/use-near-end';
import { useRowLayout } from '~/modules/common/data-grid/hooks/use-row-layout';
import { useStickyHeader } from '~/modules/common/data-grid/hooks/use-sticky-header';
import { renderMeasuringCells } from '~/modules/common/data-grid/measuring-cells';
import { PendingRows } from '~/modules/common/data-grid/pending-rows';
import { defaultRenderRow } from '~/modules/common/data-grid/row';
import { useRowDrag } from '~/modules/common/data-grid/row-drag';
import type {
  ActiveModes,
  CalculatedColumn,
  CellEdit,
  CellMouseEventHandler,
  CellNavigationMode,
  Column,
  ColumnWidths,
  GridSelection,
  RenderRowProps,
  SortColumn,
  TreeRowAttributes,
} from '~/modules/common/data-grid/types';
import { cellValue } from '~/modules/common/data-grid/utils/cell-value';
import { getNextPosition, isCtrlKeyHeldDown, isDefaultCellInput } from '~/modules/common/data-grid/utils/keyboard-utils';
import { canExitGrid, getNextSelectedCellPosition, isSamePosition } from '~/modules/common/data-grid/utils/selected-cell-utils';
import { cn } from '~/utils/cn';

export interface DataGridProps<TRow> extends Pick<ComponentProps<'div'>, 'aria-label' | 'className'> {
  columns: readonly Column<TRow>[];
  rows: readonly TRow[];
  /** Number of loading rows: in place of the rows while there are none, else below them. */
  pendingRows?: number;
  rowKeyGetter: (row: NoInfer<TRow>) => string;
  /** Runs once per committed cell edit, with the edited row. */
  onCellEdit?: (row: TRow, edit: CellEdit) => void;

  /** In px */
  rowHeight: number;
  columnWidths: ColumnWidths;
  onColumnWidthsChange: (columnWidths: ColumnWidths) => void;

  /** Makes rows selectable while the checkbox column shows. */
  selection?: GridSelection;
  isRowSelectionDisabled?: (row: TRow) => boolean;
  sortColumns?: readonly SortColumn[];
  onSortColumnsChange?: (sortColumns: SortColumn[]) => void;

  onCellClick?: CellMouseEventHandler<TRow>;
  /** Turns on row drag by the `rowDragHandle` column. */
  onRowReorder?: (fromIdx: number, toIdx: number, edge: 'top' | 'bottom') => void;
  /** Makes the middle half of each row a drop zone that reparents, for tree data. */
  onRowReparent?: (fromIdx: number, toIdx: number) => void;
  /** Checked on every drag move; a rejected zone falls back to the nearest allowed zone, else nothing drops. */
  canDropRow?: (args: { fromIdx: number; toIdx: number; zone: 'top' | 'bottom' | 'center' }) => boolean;
  /** Fills the native drag preview; defaults to a generic preview. */
  renderRowDragPreview?: (row: TRow) => ReactNode;

  enableVirtualization: boolean;
  /** Pins header rows below the sticky stack while a window-scrolled grid passes the viewport top; never below `sm` */
  enableStickyHeader?: boolean;
  /** Vertical auto-scroll of the viewport during a row drag */
  enableDragAutoScroll?: boolean;

  /** Level-triggered near-end state, reported as false on exit and on unmount. */
  onNearEndChange?: (nearEnd: boolean) => void;

  /** Defaults to `defaultRenderRow`. */
  renderRow?: (key: Key, props: RenderRowProps<TRow>) => ReactNode;
  /** Makes the grid a treegrid; each row takes the attributes returned for its index. */
  treeRow?: (rowIdx: number) => TreeRowAttributes;
  isCompact?: boolean;
  hideHeader?: boolean;
}

const navigationKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

export function DataGrid<TRow>(props: DataGridProps<TRow>) {
  const {
    columns: rawColumns,
    rows,
    pendingRows: rawPendingRows,
    rowKeyGetter,
    onCellEdit,
    rowHeight,
    columnWidths,
    onColumnWidthsChange,
    selection,
    isRowSelectionDisabled,
    sortColumns,
    onSortColumnsChange,
    onCellClick,
    onRowReorder,
    onRowReparent,
    canDropRow,
    renderRowDragPreview,
    enableVirtualization,
    enableStickyHeader: rawEnableStickyHeader,
    enableDragAutoScroll = false,
    onNearEndChange,
    renderRow = defaultRenderRow,
    className,
    treeRow,
    'aria-label': ariaLabel,
    isCompact,
    hideHeader,
  } = props;

  const currentBreakpoint = useCurrentBreakpoint();

  // `compact` is the density toggle, `mobile` the xs breakpoint; each keys a column's `modes` overrides.
  const isMobileBreakpoint = currentBreakpoint === 'xs';
  const activeModes: ActiveModes = { compact: isCompact ?? false, mobile: isMobileBreakpoint };

  // Never pinned on xs, where the header would take a row of a short screen.
  const enableStickyHeader = (rawEnableStickyHeader ?? true) && !isMobileBreakpoint && !hideHeader;
  const pendingRows = rawPendingRows ?? 0;
  const isFirstLoad = rows.length === 0 && pendingRows > 0;

  const getColumnWidth = (column: CalculatedColumn<TRow>) => columnWidths.get(column.key) ?? column.width;

  const { gridRef, viewportHeight, scrollTop, measured } = useGridDimensions(enableVirtualization);
  const { columns, templateColumns } = useCalculatedColumns({ rawColumns, getColumnWidth, currentBreakpoint, activeModes });
  const { gridTemplateColumns, handleColumnResize } = useColumnWidths(columns, templateColumns, gridRef, columnWidths, onColumnWidthsChange);
  const drag = useRowDrag({ onRowReorder, onRowReparent, canDropRow, renderRowDragPreview, renderRow, enableVirtualization });
  const checkboxes = useRowCheckboxes({ rows, rowKeyGetter, columns, selection, isRowSelectionDisabled });
  const layout = useRowLayout({
    gridRef,
    rows,
    rowKeyGetter,
    columns,
    rowHeight,
    isMobile: isMobileBreakpoint,
    hideHeader,
    pendingRows,
    enableVirtualization,
    viewportHeight,
    scrollTop,
    measured,
  });
  const active = useActiveCell({ gridRef, rows, columns, rowKeyGetter, hideHeader, onCellEdit });
  const { activePosition } = active;

  useStickyHeader(gridRef, layout.headerRowHeight, enableStickyHeader);
  useDragAutoScroll(gridRef, enableDragAutoScroll);
  useNearEnd({ totalRows: rows.length, rowOverscanEndIdx: layout.rowOverscanEndIdx, measured, onNearEndChange });

  // Stable wrapper identity, so memoized children are not invalidated.
  const handleColumnResizeLatest = useLatestCallback(handleColumnResize);
  const onSortColumnsChangeLatest = useLatestCallback(onSortColumnsChange);
  const onCellClickLatest = useLatestCallback(onCellClick);
  const updateRowLatest = useLatestCallback(active.updateRow);
  const activateCellLatest = useLatestCallback(active.activateCell);
  const editCellLatest = useLatestCallback((row: TRow, columnKey: string) => {
    const rowKey = rowKeyGetter(row);
    const position = { rowIdx: rows.findIndex((item) => rowKeyGetter(item) === rowKey), idx: columns.findIndex(({ key }) => key === columnKey) };
    if (position.rowIdx !== -1 && position.idx !== -1) active.activateCell(position, { openEditor: true });
  });
  const activateHeaderCellLatest = useLatestCallback((idx: number) => active.activateCell({ rowIdx: headerRowIdx, idx }));

  function handleCellCopy(event: ClipboardEvent<HTMLDivElement>) {
    if (!active.isActiveCellInViewport) return;
    // Text the user selected is what they mean to copy.
    if (window.getSelection()?.isCollapsed === false) return;

    const value = cellValue(rows[activePosition.rowIdx], columns[activePosition.idx].key);
    // A column whose key matches no row field copies what it renders.
    const text = cellValueToText(value) || (event.target instanceof Element ? event.target.closest('.dg-cell')?.textContent : '');
    if (!text) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
  }

  function handleCellInput(event: KeyboardEvent<HTMLDivElement>) {
    if (!active.isActiveCellInViewport) return;
    const row = rows[activePosition.rowIdx];

    if (checkboxes.isSelectable && event.shiftKey && event.key === ' ') {
      checkboxes.selectRow(row, !checkboxes.isRowSelected(rowKeyGetter(row)), false);
      event.preventDefault();
      return;
    }

    // Enter and Space belong to the cell's link or button where it has one
    const byCommand = columns[activePosition.idx].editorOptions?.byCommand;
    if (event.key === 'F2' || (!byCommand && isDefaultCellInput(event))) active.activateCell(activePosition, { openEditor: true });
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const { key, shiftKey } = event;
    const { minRowIdx, maxRowIdx, maxColIdx } = active;
    let cellNavigationMode: CellNavigationMode = 'NONE';
    // Only an open editor sends Tab here, to commit and move on; an active cell lets Tab leave the grid.
    if (key === 'Tab') {
      if (canExitGrid({ shiftKey, maxColIdx, minRowIdx, maxRowIdx, activePosition })) {
        active.commitEditorChanges();
        return;
      }

      cellNavigationMode = 'CHANGE_ROW';
    }

    // prevent scrolling and do not allow focus to leave
    event.preventDefault();

    const ctrlKey = isCtrlKeyHeldDown(event);
    const nextPosition = getNextPosition({ key, ctrlKey, shiftKey, position: activePosition, minRowIdx, maxRowIdx, maxColIdx, layout });
    if (isSamePosition(activePosition, nextPosition)) return;

    const nextActivePosition = getNextSelectedCellPosition({
      moveNext: key === 'ArrowRight' || (key === 'Tab' && !shiftKey),
      columns,
      minRowIdx,
      maxRowIdx,
      cellNavigationMode,
      currentPosition: activePosition,
      nextPosition,
    });

    active.activateCell(nextActivePosition, { shouldFocusCell: true });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (activePosition.mode === 'EDIT') return;
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('.dg-cell') === null) return;
    if (navigationKeys.has(event.key)) navigate(event);
    else handleCellInput(event);
  }

  function getCellEditor(rowIdx: number) {
    if (activePosition.mode !== 'EDIT' || activePosition.rowIdx !== rowIdx || !active.isActiveCellInViewport) return;
    const column = columns[activePosition.idx];

    return (
      <EditCell
        key={column.key}
        column={column}
        row={activePosition.row}
        rowIdx={rowIdx}
        editCell={(columnKey) => editCellLatest(activePosition.row, columnKey)}
        editRow={active.editRow}
        closeEditor={active.closeEditor}
        navigate={navigate}
      />
    );
  }

  function getViewportRows() {
    const rowElements: ReactNode[] = [];

    const { idx: activeIdx, rowIdx: activeRowIdx } = activePosition;
    const { rowOverscanStartIdx, rowOverscanEndIdx } = layout;

    const startRowIdx = active.isActiveCellInViewport && activeRowIdx < rowOverscanStartIdx ? rowOverscanStartIdx - 1 : rowOverscanStartIdx;
    const endRowIdx = active.isActiveCellInViewport && activeRowIdx > rowOverscanEndIdx ? rowOverscanEndIdx + 1 : rowOverscanEndIdx;

    for (let viewportRowIdx = startRowIdx; viewportRowIdx <= endRowIdx; viewportRowIdx++) {
      const isRowOutsideViewport = viewportRowIdx === rowOverscanStartIdx - 1 || viewportRowIdx === rowOverscanEndIdx + 1;
      const rowIdx = isRowOutsideViewport ? activeRowIdx : viewportRowIdx;

      const activeColumn = activeIdx === -1 ? undefined : columns[activeIdx];
      const rowColumns = isRowOutsideViewport && activeColumn !== undefined ? [activeColumn] : columns;

      const row = rows[rowIdx];
      const key = rowKeyGetter(row);
      const isRowSelected = checkboxes.isRowSelected(key);
      // 1 based, after the header row
      const gridRowStart = rowIdx + 2;

      rowElements.push(
        drag.renderRow(key, {
          'aria-rowindex': gridRowStart,
          ...treeRow?.(rowIdx),
          'aria-selected': checkboxes.isSelectable ? isRowSelected : undefined,
          ...(isRowOutsideViewport && { 'data-active-only': true }),
          rowIdx,
          row,
          viewportColumns: rowColumns,
          isRowSelectionDisabled: checkboxes.isDisabled(row),
          isRowSelected,
          selectRow: checkboxes.selectRow,
          onCellClick: onCellClickLatest,
          animateReorder: drag.animateReorder,
          gridRowStart,
          // Not the measured height: a cell sized from `--dg-row-height` would hold the row at its tallest
          height: layout.getRowEstimate(rowIdx),
          activeCellIdx: activeRowIdx === rowIdx ? activeIdx : undefined,
          updateRow: updateRowLatest,
          activateCell: activateCellLatest,
          editCell: editCellLatest,
          activeCellEditor: getCellEditor(rowIdx),
          renderCell: drag.renderCell,
        }),
      );
    }

    return rowElements;
  }

  return (
    <div
      role={treeRow ? 'treegrid' : 'grid'}
      aria-label={ariaLabel}
      aria-multiselectable={checkboxes.isSelectable || undefined}
      aria-colcount={columns.length}
      aria-rowcount={rows.length + 1}
      aria-busy={isFirstLoad || undefined}
      // The roving cell is the grid's one Tab stop; -1 keeps the scroll container from adding a second.
      tabIndex={-1}
      className={cn('dg text-foreground accent-primary grid h-full overflow-x-auto text-sm tabular-nums [contain:style]', className)}
      style={{
        scrollPaddingBlock: active.isActiveCellInViewport ? `${layout.headerRowHeight}px` : undefined,
        gridTemplateColumns,
        gridTemplateRows: layout.templateRows,
        '--dg-header-row-height': `${layout.headerRowHeight}px`,
      }}
      dir="ltr"
      ref={gridRef}
      onKeyDown={handleKeyDown}
      onCopy={handleCellCopy}
      data-is-compact={isCompact || undefined}
    >
      {!hideHeader && (
        <HeaderCheckboxContext value={checkboxes.header}>
          <HeaderRow
            columns={columns}
            onColumnResize={handleColumnResizeLatest}
            sortColumns={sortColumns}
            onSortColumnsChange={onSortColumnsChangeLatest}
            activeCellIdx={activePosition.rowIdx === headerRowIdx ? activePosition.idx : undefined}
            activateCell={activateHeaderCellLatest}
            shouldFocusGrid={!active.isActiveCellInBounds}
          />
        </HeaderCheckboxContext>
      )}
      {!isFirstLoad && getViewportRows()}
      {/* Below rows only near them: their tracks hold the place */}
      {pendingRows > 0 && layout.rowOverscanEndIdx >= rows.length - 1 && <PendingRows columns={columns} from={rows.length} count={pendingRows} />}

      {renderMeasuringCells(columns)}
    </div>
  );
}

function cellValueToText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'object') return 'name' in value && value.name != null ? String(value.name) : '';
  return String(value);
}

// review:unreviewed

import { type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, useRef } from 'react';
import { clampColumnWidth } from '~/modules/common/data-grid/hooks/use-column-widths';
import { useRovingTabIndex } from '~/modules/common/data-grid/hooks/use-roving-tab-index';
import type { CalculatedColumn, ResizedWidth, SortColumn } from '~/modules/common/data-grid/types';
import { isCtrlKeyHeldDown } from '~/modules/common/data-grid/utils/keyboard-utils';
import { getMergedHeaderPadding } from '~/modules/common/data-grid/utils/merge-utils';
import { getCellClassname, getCellStyle, headerCellFocusRing } from '~/modules/common/data-grid/utils/style-utils';

const stopPropagation = (event: MouseEvent) => event.stopPropagation();

interface HeaderCellProps<TRow> {
  sortColumns?: readonly SortColumn[];
  onSortColumnsChange?: (sortColumns: SortColumn[]) => void;
  activateCell: (idx: number) => void;
  onColumnResize: (column: CalculatedColumn<TRow>, width: ResizedWidth) => void;
  shouldFocusGrid: boolean;
  column: CalculatedColumn<TRow>;
  isCellActive: boolean;
}

export function HeaderCell<TRow>({
  column,
  isCellActive,
  onColumnResize,
  sortColumns,
  onSortColumnsChange,
  activateCell,
  shouldFocusGrid,
}: HeaderCellProps<TRow>) {
  // set the tabIndex to 0 when there is no selected cell so grid can receive focus
  const { tabIndex, childTabIndex, onFocus } = useRovingTabIndex(shouldFocusGrid || isCellActive);
  const sortIndex = sortColumns ? sortColumns.findIndex((sort) => sort.columnKey === column.key) : -1;
  const sortColumn = sortColumns && sortIndex > -1 ? sortColumns[sortIndex] : undefined;
  const sortDirection = sortColumn?.direction;
  const priority = sortColumns && sortColumn !== undefined && sortColumns.length > 1 ? sortIndex + 1 : undefined;
  const ariaSort = sortDirection && !priority ? (sortDirection === 'ASC' ? 'ascending' : 'descending') : undefined;
  const { sortable, resizable } = column;

  const className = getCellClassname(column, headerCellFocusRing, 'border-t-0', column.headerCellClass, {
    'cursor-pointer': sortable,
    'touch-none': resizable,
  });

  function onSort(ctrlClick: boolean) {
    if (onSortColumnsChange == null) return;
    const { sortDescendingFirst } = column;
    if (!sortColumns || sortColumn === undefined) {
      const nextSort: SortColumn = { columnKey: column.key, direction: sortDescendingFirst ? 'DESC' : 'ASC' };
      onSortColumnsChange(sortColumns && ctrlClick ? [...sortColumns, nextSort] : [nextSort]);
    } else {
      let nextSortColumn: SortColumn | undefined;
      if ((sortDescendingFirst === true && sortDirection === 'DESC') || (sortDescendingFirst !== true && sortDirection === 'ASC')) {
        nextSortColumn = { columnKey: column.key, direction: sortDirection === 'ASC' ? 'DESC' : 'ASC' };
      }
      if (ctrlClick) {
        const nextSortColumns = [...sortColumns];
        if (nextSortColumn) nextSortColumns[sortIndex] = nextSortColumn;
        else nextSortColumns.splice(sortIndex, 1);
        onSortColumnsChange(nextSortColumns);
      } else {
        onSortColumnsChange(nextSortColumn ? [nextSortColumn] : []);
      }
    }
  }

  function handleFocus(event: FocusEvent<HTMLDivElement>) {
    onFocus?.(event);
    if (shouldFocusGrid) activateCell(0);
  }

  function onMouseDown() {
    activateCell(column.idx);
  }

  function onClick(event: MouseEvent<HTMLSpanElement>) {
    if (sortable) onSort(event.ctrlKey || event.metaKey);
  }

  function onKeyDown(event: KeyboardEvent<HTMLSpanElement>) {
    const { key } = event;
    if (sortable && (key === ' ' || key === 'Enter')) {
      // prevent scrolling
      event.preventDefault();
      onSort(event.ctrlKey || event.metaKey);
    } else if (resizable && !event.shiftKey && isCtrlKeyHeldDown(event) && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      // stopPropagation prevents grid navigation during column resize
      event.stopPropagation();
      const { width } = event.currentTarget.getBoundingClientRect();
      const offset = key === 'ArrowLeft' ? -10 : 10;
      const newWidth = clampColumnWidth(width + offset, column);
      if (newWidth === width) return;
      onColumnResize(column, newWidth);
    }
  }

  // The measuring cells hold row 1 of every column track: an auto-placed header would drop below them
  const style: CSSProperties = { ...getCellStyle(column), gridRowStart: 1, paddingInlineStart: getMergedHeaderPadding(column) };

  const content = column.renderHeaderCell({ column, sortDirection, priority, tabIndex: childTabIndex });

  return (
    <div
      role="columnheader"
      aria-colindex={column.idx + 1}
      aria-selected={isCellActive}
      aria-sort={ariaSort}
      // On the cell itself: a keyboard focus lands here, and the tooltip looks up from its target
      {...(column.icon && typeof column.name === 'string' && { 'data-tooltip': 'slim', 'data-tooltip-content': column.name })}
      {...{ tabIndex, className, style, onMouseDown, onClick, onKeyDown }}
      onFocus={handleFocus}
    >
      {content}

      {resizable && <ResizeHandle column={column} onColumnResize={onColumnResize} />}
    </div>
  );
}

type ResizeHandleProps<TRow> = Pick<HeaderCellProps<TRow>, 'column' | 'onColumnResize'>;

function ResizeHandle<TRow>({ column, onColumnResize }: ResizeHandleProps<TRow>) {
  const resizingOffsetRef = useRef<number>(undefined);
  const initialLeftRef = useRef<number>(undefined);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    // Grabbing the handle does not select its header cell: a cancelled pointerdown sends no compatibility mousedown
    event.preventDefault();

    const { currentTarget, pointerId } = event;
    const headerCell = currentTarget.parentElement;
    if (!headerCell) return;
    currentTarget.setPointerCapture(pointerId);
    const { right, left } = headerCell.getBoundingClientRect();
    resizingOffsetRef.current = right - event.clientX;
    initialLeftRef.current = left;
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const offset = resizingOffsetRef.current;
    const initialLeft = initialLeftRef.current;
    const headerCell = event.currentTarget.parentElement;
    if (offset === undefined || initialLeft === undefined || !headerCell) return;
    const { width } = headerCell.getBoundingClientRect();
    // Use initial left edge so left-side column shifts don't eat the drag delta
    const newWidth = event.clientX + offset - initialLeft;
    if (width > 0 && newWidth !== width) onColumnResize(column, newWidth);
  }

  function onLostPointerCapture() {
    resizingOffsetRef.current = undefined;
    initialLeftRef.current = undefined;
  }

  function onDoubleClick() {
    onColumnResize(column, 'max-content');
  }

  return (
    <div
      aria-hidden
      className='after:bg-foreground/30 hover:after:bg-primary/80 absolute inset-y-0 inset-e-0 w-4 cursor-col-resize after:absolute after:inset-e-0 after:top-1/2 after:h-4 after:w-0.5 after:-translate-y-1/2 after:rounded-full after:content-[""]'
      onClick={stopPropagation}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      // pointerup does not fire after pointer down -> alt+tab -> pointer up over another window.
      onLostPointerCapture={onLostPointerCapture}
      onDoubleClick={onDoubleClick}
    />
  );
}

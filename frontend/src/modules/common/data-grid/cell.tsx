// review:unreviewed

import { PencilIcon } from 'lucide-react';
import { type Key, type MouseEvent, memo } from 'react';
import { useRovingTabIndex } from '~/modules/common/data-grid/hooks/use-roving-tab-index';
import type { CalculatedColumn, CellEdit, CellRendererProps, MergedSlots } from '~/modules/common/data-grid/types';
import { isCellEditableUtil } from '~/modules/common/data-grid/utils/selected-cell-utils';
import { bodyCellFocusRing, getCellClassname, getCellStyle } from '~/modules/common/data-grid/utils/style-utils';

// Rows build their cells in a loop, which the compiler cannot cache per cell: memo skips a cell whose props stay the same.
export const CellComponent = memo(Cell) as typeof Cell;

function Cell<TRow>({ column, isCellActive, row, rowIdx, className, onCellClick, updateRow, activateCell, ref }: CellRendererProps<TRow>) {
  const { tabIndex, childTabIndex, onFocus } = useRovingTabIndex(isCellActive);

  const { cellClass } = column;

  const isEditable = isCellEditableUtil(column, row);
  const editorCursor = isEditable ? (column.editorOptions?.editorType === 'select' ? 'cursor-pointer' : 'cursor-text') : undefined;

  className = getCellClassname(column, bodyCellFocusRing, editorCursor, typeof cellClass === 'function' ? cellClass(row) : cellClass, className);

  const effectiveTabIndex = column.focusable === false ? -1 : tabIndex;

  function openEditor() {
    activateCell({ rowIdx, idx: column.idx }, { openEditor: true });
  }

  function handleMouseDown(event: MouseEvent<HTMLDivElement>) {
    // Focuses without scrolling: the cell's scroll margin would jump the page. Row drag needs the mousedown default.
    event.currentTarget.focus({ preventScroll: true });
    activateCell({ rowIdx, idx: column.idx });
  }

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    onCellClick?.({ rowIdx, row, column, openEditor }, event);
  }

  return (
    <div
      role="gridcell"
      aria-colindex={column.idx + 1} // aria-colindex is 1-based
      aria-selected={isCellActive}
      aria-readonly={!isEditable || undefined}
      tabIndex={effectiveTabIndex}
      className={className}
      style={getCellStyle(column)}
      onClick={handleClick}
      onMouseDown={handleMouseDown}
      onDoubleClick={openEditor}
      onFocus={onFocus}
      ref={ref}
    >
      {column.mergedSlots != null ? (
        <MergedCellContent {...{ column, row, rowIdx, updateRow }} slots={column.mergedSlots} isCellEditable={isEditable} tabIndex={childTabIndex} />
      ) : (
        renderCellContent(column, {
          column,
          row,
          rowIdx,
          isCellEditable: isEditable,
          tabIndex: childTabIndex,
          onRowChange: (newRow: TRow) => updateRow(newRow, { columnKey: column.key, rowIdx }),
        })
      )}
      {isEditable && (
        <PencilIcon className="text-muted-foreground pointer-events-none absolute top-2 right-2 hidden size-3 sm:group-hover/cell:block" />
      )}
    </div>
  );
}

interface MergedCellContentProps<TRow> {
  column: CalculatedColumn<TRow>;
  slots: MergedSlots<TRow>;
  row: TRow;
  rowIdx: number;
  isCellEditable: boolean;
  tabIndex: number;
  updateRow: (row: TRow, edit: CellEdit) => void;
}

/** Slots render no placeholder; an empty slot collapses unless it has a fixed width. */
function MergedCellContent<TRow>({ column, slots, row, rowIdx, isCellEditable, tabIndex, updateRow }: MergedCellContentProps<TRow>) {
  const children = slots.map(({ column: slotColumn, width }) => {
    const content = slotColumn.renderCell({
      column: slotColumn,
      row,
      rowIdx,
      isCellEditable: false,
      tabIndex,
      onRowChange: (newRow: TRow) => updateRow(newRow, { columnKey: slotColumn.key, rowIdx }),
    });
    // A fixed width holds its place in a row without content, keeping the merge target's content in line with its header
    if (content == null && width == null) return null;
    return (
      <span key={slotColumn.key} style={width != null ? { width } : undefined} className="inline-flex min-w-0 shrink-0 items-center">
        {content}
      </span>
    );
  });

  return (
    <div className="flex min-w-0 grow items-center gap-2">
      {children.some((child) => child !== null) && (
        <div data-is-compact="true" className="flex min-w-0 shrink-0 items-center gap-2">
          {children}
        </div>
      )}
      <div data-tile-main className="min-w-0 flex-1">
        {renderCellContent(column, {
          column,
          row,
          rowIdx,
          isCellEditable,
          tabIndex,
          onRowChange: (newRow: TRow) => updateRow(newRow, { columnKey: column.key, rowIdx }),
        })}
      </div>
    </div>
  );
}

function renderCellContent<TRow>(column: CellRendererProps<TRow>['column'], props: Parameters<typeof column.renderCell>[0]) {
  const content = column.renderCell(props);
  if (content == null && column.placeholderValue != null) {
    return <span className="text-muted-foreground">{column.placeholderValue}</span>;
  }
  return content;
}

export const defaultRenderCell = <TRow,>(key: Key, props: CellRendererProps<TRow>) => <CellComponent key={key} {...props} />;

// review:unreviewed

import { ChevronDownIcon, PencilIcon } from 'lucide-react';
import { type Key, type MouseEvent, memo } from 'react';
import { flushSync } from 'react-dom';
import { useRovingTabIndex } from '~/modules/common/data-grid/hooks/use-roving-tab-index';
import type { CalculatedColumn, CellEdit, CellRendererProps, MergedSlots } from '~/modules/common/data-grid/types';
import { isCellEditableUtil } from '~/modules/common/data-grid/utils/selected-cell-utils';
import { bodyCellFocusRing, getCellClassname, getCellStyle } from '~/modules/common/data-grid/utils/style-utils';

// Rows build their cells in a loop, which the compiler cannot cache per cell: memo skips a cell whose props stay the same.
export const CellComponent = memo(Cell) as typeof Cell;

function Cell<TRow>({ column, isCellActive, row, rowIdx, className, onCellClick, updateRow, activateCell, editCell, ref }: CellRendererProps<TRow>) {
  const { tabIndex, childTabIndex, onFocus } = useRovingTabIndex(isCellActive);

  const { cellClass } = column;

  const isEditable = isCellEditableUtil(column, row);
  const editsOnClick = isEditable && !column.editorOptions?.byCommand;
  const isSelect = column.editorOptions?.editorType === 'select';
  const EditIcon = isSelect ? ChevronDownIcon : PencilIcon;
  const editorCursor = editsOnClick ? (isSelect ? 'cursor-pointer' : 'cursor-text') : undefined;

  className = getCellClassname(column, bodyCellFocusRing, editorCursor, typeof cellClass === 'function' ? cellClass(row) : cellClass, className);

  const effectiveTabIndex = column.focusable === false ? -1 : tabIndex;

  const editRowCell = (columnKey: string) => editCell(row, columnKey);

  function handleMouseDown(event: MouseEvent<HTMLDivElement>) {
    const cell = event.currentTarget;
    const activate = () => activateCell({ rowIdx, idx: column.idx });
    // A press beside the cell's control focuses the control, as the arrow keys do: only an active cell passes its focus on
    if (event.target === cell) flushSync(activate);
    else activate();
    // Focuses without scrolling: the cell's scroll margin would jump the page. Row drag needs the mousedown default.
    cell.focus({ preventScroll: true });
  }

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    const cell = event.currentTarget;
    // A click in a popup of the cell reaches it through React alone, and a drag that selected its text is no click
    if (!(event.target instanceof Node && cell.contains(event.target)) || selectsTextOf(cell)) return;
    if (editsOnClick) editRowCell(column.key);
    onCellClick?.({ rowIdx, row, column }, event);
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
      onFocus={onFocus}
      ref={ref}
    >
      {column.mergedSlots != null ? (
        <MergedCellContent
          {...{ column, row, rowIdx, updateRow, editRowCell }}
          slots={column.mergedSlots}
          isCellEditable={isEditable}
          tabIndex={childTabIndex}
        />
      ) : (
        renderCellContent(column, {
          column,
          row,
          rowIdx,
          isCellEditable: isEditable,
          tabIndex: childTabIndex,
          onRowChange: (newRow: TRow) => updateRow(newRow, { columnKey: column.key, rowIdx }),
          editCell: editRowCell,
        })
      )}
      {editsOnClick && (
        // A touch screen has no hover to show it on
        <EditIcon className="text-muted-foreground pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 sm:hidden sm:group-focus-within/cell:block sm:group-hover/cell:block" />
      )}
    </div>
  );
}

function selectsTextOf(cell: HTMLElement) {
  const selection = window.getSelection();
  return selection !== null && !selection.isCollapsed && selection.containsNode(cell, true);
}

interface MergedCellContentProps<TRow> {
  column: CalculatedColumn<TRow>;
  slots: MergedSlots<TRow>;
  row: TRow;
  rowIdx: number;
  isCellEditable: boolean;
  tabIndex: number;
  updateRow: (row: TRow, edit: CellEdit) => void;
  editRowCell: (columnKey: string) => void;
}

/** Slots render no placeholder; an empty slot collapses unless it has a fixed width. */
function MergedCellContent<TRow>({ column, slots, row, rowIdx, isCellEditable, tabIndex, updateRow, editRowCell }: MergedCellContentProps<TRow>) {
  const children = slots.map(({ column: slotColumn, width }) => {
    const content = slotColumn.renderCell({
      column: slotColumn,
      row,
      rowIdx,
      isCellEditable: false,
      tabIndex,
      onRowChange: (newRow: TRow) => updateRow(newRow, { columnKey: slotColumn.key, rowIdx }),
      editCell: editRowCell,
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
          editCell: editRowCell,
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

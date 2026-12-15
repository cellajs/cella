// review:unreviewed

import type { CalculatedColumn, CellNavigationMode, Position } from '~/modules/common/data-grid/types';

export const isSamePosition = (p1: Position, p2: Position) => p1.idx === p2.idx && p1.rowIdx === p2.rowIdx;

export function isCellEditableUtil<TRow>(column: CalculatedColumn<TRow>, row: TRow): boolean {
  const opens = column.renderEditCell != null || column.onActivate != null;
  return opens && (typeof column.editable === 'function' ? column.editable(row) : column.editable) !== false;
}

interface GetNextSelectedCellPositionOptions<TRow> {
  moveNext: boolean;
  cellNavigationMode: CellNavigationMode;
  columns: readonly CalculatedColumn<TRow>[];
  minRowIdx: number;
  maxRowIdx: number;
  currentPosition: Position;
  nextPosition: Position;
}

function findNextFocusableColumn<TRow>(columns: readonly CalculatedColumn<TRow>[], startIdx: number, direction: 1 | -1): number {
  let idx = startIdx;
  const maxIdx = columns.length - 1;

  while (idx >= 0 && idx <= maxIdx) {
    const column = columns[idx];
    if (column.focusable !== false) return idx;
    idx += direction;
  }

  return direction === 1 ? maxIdx + 1 : -1;
}

export function getNextSelectedCellPosition<TRow>({
  moveNext,
  cellNavigationMode,
  columns,
  minRowIdx,
  maxRowIdx,
  currentPosition: { idx: currentIdx },
  nextPosition,
}: GetNextSelectedCellPositionOptions<TRow>): Position {
  let { idx: nextIdx, rowIdx: nextRowIdx } = nextPosition;
  const columnsCount = columns.length;

  if (nextIdx >= 0 && nextIdx < columnsCount && nextRowIdx >= 0) {
    const column = columns[nextIdx];
    if (column.focusable === false) {
      const direction = moveNext ? 1 : -1;
      const focusableIdx = findNextFocusableColumn(columns, nextIdx + direction, direction);
      nextIdx = focusableIdx >= 0 && focusableIdx < columnsCount ? focusableIdx : currentIdx;
    }
  }

  if (cellNavigationMode === 'CHANGE_ROW') {
    const isAfterLastColumn = nextIdx === columnsCount;
    const isBeforeFirstColumn = nextIdx === -1;

    if (isAfterLastColumn) {
      const isLastRow = nextRowIdx === maxRowIdx;
      if (!isLastRow) {
        nextIdx = 0;
        nextRowIdx += 1;
      }
    } else if (isBeforeFirstColumn) {
      const isFirstRow = nextRowIdx === minRowIdx;
      if (!isFirstRow) {
        nextRowIdx -= 1;
        nextIdx = columnsCount - 1;
      }
    }
  }

  return { idx: nextIdx, rowIdx: nextRowIdx };
}

interface CanExitGridOptions {
  maxColIdx: number;
  minRowIdx: number;
  maxRowIdx: number;
  activePosition: Position;
  shiftKey: boolean;
}

export function canExitGrid({ maxColIdx, minRowIdx, maxRowIdx, activePosition: { rowIdx, idx }, shiftKey }: CanExitGridOptions): boolean {
  const atLastCellInRow = idx === maxColIdx;
  const atFirstCellInRow = idx === 0;
  const atLastRow = rowIdx === maxRowIdx;
  const atFirstRow = rowIdx === minRowIdx;

  return shiftKey ? atFirstCellInRow && atFirstRow : atLastCellInRow && atLastRow;
}

// review:unreviewed

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ActivateCellOptions, CalculatedColumn, CellEdit, Position } from '~/modules/common/data-grid/types';
import { liveCellRef } from '~/modules/common/data-grid/utils/live-cell-ref';
import { isCellEditableUtil, isSamePosition } from '~/modules/common/data-grid/utils/selected-cell-utils';

const scrollIntoView = (element: Element | null) => element?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' });

/** The header row's `rowIdx`; body rows count from 0. */
export const headerRowIdx = -1;

interface SelectCellState extends Position {
  readonly mode: 'SELECT';
}

interface EditCellState<TRow> extends Position {
  readonly mode: 'EDIT';
  readonly row: TRow;
  readonly originalRow: TRow;
}

const getCellToScroll = (grid: HTMLDivElement) => grid.querySelector<HTMLDivElement>(':scope > [role="row"] > [tabindex="0"]');

interface ActiveCellArgs<TRow> {
  gridRef: RefObject<HTMLDivElement | null>;
  rows: readonly TRow[];
  columns: readonly CalculatedColumn<TRow>[];
  rowKeyGetter: (row: TRow) => string;
  hideHeader: boolean | undefined;
  onCellEdit: ((row: TRow, edit: CellEdit) => void) | undefined;
}

/** The grid's one active cell, which keyboard and mouse move, and its editor: it follows its row when the rows change. */
export function useActiveCell<TRow>({ gridRef, rows, columns, rowKeyGetter, hideHeader, onCellEdit }: ActiveCellArgs<TRow>) {
  const minRowIdx = hideHeader ? 0 : headerRowIdx;
  const maxRowIdx = rows.length - 1;
  const maxColIdx = columns.length - 1;

  const [activePosition, setActivePosition] = useState((): SelectCellState | EditCellState<TRow> => ({
    idx: -1,
    rowIdx: minRowIdx - 1,
    mode: 'SELECT',
  }));
  const [prevRows, setPrevRows] = useState(rows);

  const shouldFocusCellRef = useRef(false);
  // Skips the scroll when an editor closes onto the same cell: its sticky-header margin would jump the page.
  const skipScrollOnFocusRef = useRef(false);
  // Blocks a second commit when both `commitEditorChanges` and `EditCell`'s outside-click handler fire.
  const editCommittedRef = useRef(false);

  const isColIdxWithinBounds = (idx: number) => idx >= 0 && idx <= maxColIdx;
  const isCellWithinActivationBounds = ({ idx, rowIdx }: Position) => rowIdx >= minRowIdx && rowIdx <= maxRowIdx && isColIdxWithinBounds(idx);
  const isCellWithinViewportBounds = ({ idx, rowIdx }: Position) => rowIdx >= 0 && rowIdx < rows.length && isColIdxWithinBounds(idx);

  function updateRow(row: TRow, edit: CellEdit) {
    if (row !== rows[edit.rowIdx]) onCellEdit?.(row, edit);
  }

  function commitEditorChanges() {
    if (activePosition.mode !== 'EDIT' || editCommittedRef.current) return;
    editCommittedRef.current = true;
    updateRow(activePosition.row, { columnKey: columns[activePosition.idx].key, rowIdx: activePosition.rowIdx });
  }

  function openEditor(position: Position) {
    const column = columns[position.idx];
    const row = rows[position.rowIdx];
    if (column.onActivate) {
      const cell = gridRef.current?.querySelector<HTMLElement>(
        `:scope > [aria-rowindex="${position.rowIdx + 2}"] > [aria-colindex="${position.idx + 1}"]`,
      );
      column.onActivate(row, liveCellRef(cell ?? null));
    } else {
      setActivePosition({ ...position, mode: 'EDIT', row, originalRow: row });
    }
  }

  function activateCell(position: Position, options?: ActivateCellOptions): void {
    if (!isCellWithinActivationBounds(position)) return;
    commitEditorChanges();

    if (options?.openEditor && isCellWithinViewportBounds(position) && isCellEditableUtil(columns[position.idx], rows[position.rowIdx])) {
      openEditor(position);
    } else if (isSamePosition(activePosition, position)) {
      const grid = gridRef.current;
      // Scroll only for explicit keyboard or programmatic focus: mouse-activated cells are already visible.
      if (options?.shouldFocusCell === true && grid) scrollIntoView(getCellToScroll(grid));
    } else {
      shouldFocusCellRef.current = options?.shouldFocusCell === true;
      setActivePosition({ ...position, mode: 'SELECT' });
    }
  }

  function closeEditor(shouldFocusCell: boolean) {
    shouldFocusCellRef.current = shouldFocusCell;
    skipScrollOnFocusRef.current = true;
    setActivePosition(({ idx, rowIdx }) => ({ idx, rowIdx, mode: 'SELECT' }));
  }

  /** The open editor's row: kept while editing, reported and closed on commit. */
  function editRow(row: TRow, commitChanges: boolean, shouldFocusCell: boolean) {
    if (!commitChanges) {
      setActivePosition((position) => ({ ...position, row }));
      return;
    }
    if (editCommittedRef.current) return;
    editCommittedRef.current = true;
    updateRow(row, { columnKey: columns[activePosition.idx].key, rowIdx: activePosition.rowIdx });
    closeEditor(shouldFocusCell);
  }

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!shouldFocusCellRef.current || !grid) return;
    shouldFocusCellRef.current = false;
    const shouldScroll = !skipScrollOnFocusRef.current;
    skipScrollOnFocusRef.current = false;
    const cell = getCellToScroll(grid);
    if (cell === null) return;
    if (shouldScroll) scrollIntoView(cell);
    cell.focus({ preventScroll: true });
    // `activePosition.mode` is a dep so an EDIT to SELECT transition on the same cell still refocuses it.
  }, [gridRef, activePosition.idx, activePosition.rowIdx, activePosition.mode]);

  // Resets the commit guard after render, once the old EditCell has unmounted and dropped its outside-click handler.
  useEffect(() => {
    if (activePosition.mode === 'EDIT') editCommittedRef.current = false;
  }, [activePosition.mode]);

  // The active cell follows its row to a new index: Tab and the arrows continue from the moved row.
  if (rows !== prevRows) {
    setPrevRows(rows);
    const before = activePosition.mode === 'EDIT' ? activePosition.originalRow : prevRows[activePosition.rowIdx];
    const key = before === undefined ? undefined : rowKeyGetter(before);
    const movedTo = key === undefined ? -1 : rows.findIndex((row) => rowKeyGetter(row) === key);
    // An outside change to the edited row ends the edit; an unchanged row keeps it open at its new index.
    if (activePosition.mode === 'EDIT' && rows[movedTo] !== activePosition.originalRow) {
      setActivePosition(({ idx, rowIdx }) => ({ idx, rowIdx, mode: 'SELECT' }));
    } else if (movedTo !== -1 && movedTo !== activePosition.rowIdx) setActivePosition({ ...activePosition, rowIdx: movedTo });
  } else if (activePosition.idx > maxColIdx || activePosition.rowIdx > maxRowIdx) {
    setActivePosition({ idx: -1, rowIdx: minRowIdx - 1, mode: 'SELECT' });
  }

  // The grid's tab stop sits on the first header cell; without a header row it needs a cell of the first row.
  const firstFocusableIdx = hideHeader && rows.length > 0 && activePosition.rowIdx < 0 ? columns.findIndex((column) => column.focusable) : -1;
  if (firstFocusableIdx !== -1) setActivePosition({ idx: firstFocusableIdx, rowIdx: 0, mode: 'SELECT' });

  return {
    activePosition,
    minRowIdx,
    maxRowIdx,
    maxColIdx,
    isActiveCellInBounds: isCellWithinActivationBounds(activePosition),
    isActiveCellInViewport: isCellWithinViewportBounds(activePosition),
    activateCell,
    commitEditorChanges,
    updateRow,
    editRow,
    closeEditor,
  };
}

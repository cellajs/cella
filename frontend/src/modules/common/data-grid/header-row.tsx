// review:unreviewed

import { HeaderCell } from '~/modules/common/data-grid/header-cell';
import type { CalculatedColumn, ResizedWidth, SortColumn } from '~/modules/common/data-grid/types';

interface HeaderRowProps<TRow> {
  sortColumns?: readonly SortColumn[];
  onSortColumnsChange?: (sortColumns: SortColumn[]) => void;
  columns: readonly CalculatedColumn<TRow>[];
  onColumnResize: (column: CalculatedColumn<TRow>, width: ResizedWidth) => void;
  /** Activates the header cell of the column at this index. */
  activateCell: (idx: number) => void;
  activeCellIdx: number | undefined;
  shouldFocusGrid: boolean;
}

export function HeaderRow<TRow>({
  columns,
  onColumnResize,
  sortColumns,
  onSortColumnsChange,
  activeCellIdx,
  activateCell,
  shouldFocusGrid,
}: HeaderRowProps<TRow>) {
  return (
    <div
      role="row"
      aria-rowindex={1} // aria-rowindex is 1 based
      className="dg-header-row group-label contents"
    >
      {columns.map((column, index) => (
        <HeaderCell<TRow>
          key={column.key}
          column={column}
          {...{ onColumnResize, onSortColumnsChange, sortColumns, activateCell }}
          isCellActive={activeCellIdx === column.idx}
          shouldFocusGrid={shouldFocusGrid && index === 0}
        />
      ))}
    </div>
  );
}

// review:unreviewed

import { memo } from 'react';
import { HeaderCell } from './header-cell';
import type { CalculatedColumn, Maybe, ResizedWidth, SortColumn } from './types';

interface HeaderRowProps<TRow> {
  sortColumns?: Maybe<readonly SortColumn[]>;
  onSortColumnsChange?: Maybe<(sortColumns: SortColumn[]) => void>;
  columns: readonly CalculatedColumn<TRow>[];
  onColumnResize: (column: CalculatedColumn<TRow>, width: ResizedWidth) => void;
  /** Selects the header cell of the column at this index. */
  selectCell: (idx: number) => void;
  selectedCellIdx: number | undefined;
  shouldFocusGrid: boolean;
}

function HeaderRow<TRow>({
  columns,
  onColumnResize,
  sortColumns,
  onSortColumnsChange,
  selectedCellIdx,
  selectCell,
  shouldFocusGrid,
}: HeaderRowProps<TRow>) {
  return (
    <div
      role="row"
      aria-rowindex={1} // aria-rowindex is 1 based
      className="rdg-header-row group-label contents"
    >
      {columns.map((column, index) => (
        <HeaderCell<TRow>
          key={column.key}
          column={column}
          {...{ onColumnResize, onSortColumnsChange, sortColumns, selectCell }}
          isCellSelected={selectedCellIdx === column.idx}
          shouldFocusGrid={shouldFocusGrid && index === 0}
        />
      ))}
    </div>
  );
}

const HeaderRowMemo = memo(HeaderRow) as typeof HeaderRow;

export { HeaderRowMemo as HeaderRow };

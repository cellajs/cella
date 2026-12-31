// review:unreviewed

import { type HTMLMotionProps, motion, useReducedMotion } from 'motion/react';
import { type Key, memo, type ReactNode } from 'react';
import { RowCheckboxContext } from '~/modules/common/data-grid/checkbox-column';
import type { RenderRowProps } from '~/modules/common/data-grid/types';
import { cn } from '~/utils/cn';

// A subgrid row keeps the root grid's column tracks and gives drag and drop a hit-test box.
const rowClassname = 'dg-row group/row col-span-full grid grid-cols-subgrid aria-selected:bg-accent aria-selected:hover:bg-accent';

// The grid builds rows in a loop, which the compiler cannot cache per row: memo skips a row whose props stay the same.
const RowComponent = memo(Row) as typeof Row;

function Row<TRow>({
  className,
  rowIdx,
  gridRowStart,
  height,
  activeCellIdx,
  isRowSelectionDisabled,
  isRowSelected,
  selectRow,
  row,
  viewportColumns,
  activeCellEditor,
  onCellClick,
  updateRow,
  activateCell,
  editCell,
  renderCell,
  animateReorder,
  style,
  ...props
}: RenderRowProps<TRow>) {
  const reducedMotion = useReducedMotion();

  className = cn(rowClassname, `dg-row-${rowIdx % 2 === 0 ? 'even' : 'odd'}`, className);

  const cells: ReactNode[] = [];

  for (const column of viewportColumns) {
    const isCellActive = activeCellIdx === column.idx;

    if (isCellActive && activeCellEditor) {
      cells.push(activeCellEditor);
    } else {
      cells.push(renderCell(column.key, { column, row, rowIdx, isCellActive, onCellClick, updateRow, activateCell, editCell }));
    }
  }

  const checkbox = {
    checked: isRowSelected,
    disabled: isRowSelectionDisabled,
    onChange: (checked: boolean, isShiftClick: boolean) => selectRow(row, checked, isShiftClick),
  };

  const rowStyle = { gridRowStart, '--dg-row-height': `${height}px`, ...style };

  if (animateReorder) {
    return (
      <RowCheckboxContext value={checkbox}>
        <motion.div
          role="row"
          // Position only: rows keep their size on reorder, and scaling would distort cell borders.
          layout={reducedMotion ? false : 'position'}
          // Only a new index animates: content that grows above the grid moves the rows at once.
          layoutDependency={rowIdx}
          className={className}
          style={rowStyle}
          // React's drag and animation handler types collide with motion's; the runtime props are compatible.
          {...(props as unknown as HTMLMotionProps<'div'>)}
        >
          {cells}
        </motion.div>
      </RowCheckboxContext>
    );
  }

  return (
    <RowCheckboxContext value={checkbox}>
      <div role="row" className={className} style={rowStyle} {...props}>
        {cells}
      </div>
    </RowCheckboxContext>
  );
}

export const defaultRenderRow = <TRow,>(key: Key, props: RenderRowProps<TRow>) => <RowComponent key={key} {...props} />;

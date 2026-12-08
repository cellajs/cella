import { Skeleton } from '~/modules/ui/skeleton';
import type { CalculatedColumn } from './types';
import { cn, getCellClassname, getCellStyle } from './utils/style-utils';

/** Bar widths by row: the bars differ in length as text does. */
const barWidths = ['w-3/5', 'w-2/5', 'w-2/3', 'w-1/2'];

interface PendingRowsProps<R, SR> {
  columns: readonly CalculatedColumn<R, SR>[];
  count: number;
}

/** Rows of one bar per cell on the grid's column tracks, in place of rows on their way. */
export function PendingRows<R, SR>({ columns, count }: PendingRowsProps<R, SR>) {
  const rowIdxs = Array.from({ length: count }, (_, rowIdx) => rowIdx);
  return rowIdxs.map((rowIdx) => (
    // Grid row 1 is the header
    <div key={rowIdx} aria-hidden className="rdg-row col-span-full grid grid-cols-subgrid" style={{ gridRowStart: rowIdx + 2 }}>
      {columns.map((column) => (
        <div key={column.key} className={getCellClassname(column)} style={getCellStyle(column)}>
          {/* A slot of a merged cell has no width of its own to take a share of */}
          <Skeleton className={cn('h-3 min-w-8', barWidths[rowIdx % barWidths.length])} />
        </div>
      ))}
    </div>
  ));
}

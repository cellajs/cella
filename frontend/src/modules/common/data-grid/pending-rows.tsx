// review:unreviewed

import type { CalculatedColumn } from '~/modules/common/data-grid/types';
import { getCellClassname, getCellStyle } from '~/modules/common/data-grid/utils/style-utils';
import { Skeleton } from '~/modules/ui/skeleton';
import { cn } from '~/utils/cn';

/** Bar widths cycle by row: the bars differ in length like lines of text. */
const barWidths = ['w-3/5', 'w-2/5', 'w-2/3', 'w-1/2'];

/** A column this narrow, in px, holds an icon or a checkbox. */
const iconColumnWidth = 56;

interface PendingRowsProps<TRow> {
  columns: readonly CalculatedColumn<TRow>[];
  /** The number of rows above them. */
  from: number;
  count: number;
}

export function PendingRows<TRow>({ columns, from, count }: PendingRowsProps<TRow>) {
  const rowIdxs = Array.from({ length: count }, (_, rowIdx) => rowIdx);
  return rowIdxs.map((rowIdx) => (
    // Grid row 1 is the header
    <div key={rowIdx} aria-hidden className="dg-row col-span-full grid grid-cols-subgrid" style={{ gridRowStart: from + rowIdx + 2 }}>
      {columns.map((column) => (
        <div key={column.key} className={getCellClassname(column)} style={getCellStyle(column)}>
          <Skeleton
            className={
              typeof column.width === 'number' && column.width <= iconColumnWidth
                ? 'mx-auto size-4'
                : cn('h-3 min-w-8', barWidths[rowIdx % barWidths.length])
            }
          />
        </div>
      ))}
    </div>
  ));
}

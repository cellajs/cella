// review:unreviewed

import { type RefObject, useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { measureColumnWidth } from '~/modules/common/data-grid/measuring-cells';
import type { CalculatedColumn, ColumnWidths, ResizedWidth } from '~/modules/common/data-grid/types';

export function clampColumnWidth<TRow>(width: number, { minWidth, maxWidth }: CalculatedColumn<TRow>): number {
  const clampedWidth = Math.max(width, minWidth);

  if (typeof maxWidth === 'number' && maxWidth >= minWidth) return Math.min(clampedWidth, maxWidth);

  return clampedWidth;
}

/** A resize pins the column it moves to a pixel width; every other column keeps its own track. */
export function useColumnWidths<TRow>(
  columns: readonly CalculatedColumn<TRow>[],
  templateColumns: readonly string[],
  gridRef: RefObject<HTMLDivElement | null>,
  columnWidths: ColumnWidths,
  onColumnWidthsChange: (columnWidths: ColumnWidths) => void,
) {
  const [columnToAutoResize, setColumnToAutoResize] = useState<{ readonly key: string; readonly width: 'max-content' } | null>(null);

  const newTemplateColumns = [...templateColumns];
  let needsMeasurement = false;

  if (columnToAutoResize !== null) {
    for (const { key, idx } of columns) {
      if (key === columnToAutoResize.key) {
        newTemplateColumns[idx] = 'max-content';
        needsMeasurement = true;
        break;
      }
    }
  }

  const gridTemplateColumns = newTemplateColumns.join(' ');

  useLayoutEffect(() => {
    if (!needsMeasurement || columnToAutoResize === null) return;

    const resizingKey = columnToAutoResize.key;
    const oldWidth = columnWidths.get(resizingKey);
    const newWidth = measureColumnWidth(gridRef, resizingKey);

    if (newWidth !== undefined && oldWidth !== newWidth) {
      const newColumnWidths = new Map(columnWidths);
      newColumnWidths.set(resizingKey, newWidth);
      onColumnWidthsChange(newColumnWidths);
    }

    setColumnToAutoResize(null);
  });

  function handleColumnResize(column: CalculatedColumn<TRow>, nextWidth: ResizedWidth) {
    if (nextWidth === 'max-content') {
      setColumnToAutoResize({ key: column.key, width: nextWidth });
      return;
    }

    const newColumnWidths = new Map(columnWidths);
    newColumnWidths.set(column.key, clampColumnWidth(nextWidth, column));
    // The new track renders before the next pointermove reads the header cell's width.
    flushSync(() => onColumnWidthsChange(newColumnWidths));
  }

  return { gridTemplateColumns, handleColumnResize } as const;
}

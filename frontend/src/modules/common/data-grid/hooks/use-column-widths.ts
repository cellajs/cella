import { useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type { CalculatedColumn, ColumnWidths, ResizedWidth } from '../types';
import { clampColumnWidth } from '../utils/grid-utils';

/** A resize pins the column it moves to a pixel width; every other column keeps its own track. */
export function useColumnWidths<R, SR>(
  columns: readonly CalculatedColumn<R, SR>[],
  templateColumns: readonly string[],
  gridRef: React.RefObject<HTMLDivElement | null>,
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

  function handleColumnResize(column: CalculatedColumn<R, SR>, nextWidth: ResizedWidth) {
    // Double-click auto-resize: use CSS measurement flow
    if (nextWidth === 'max-content') {
      setColumnToAutoResize({ key: column.key, width: nextWidth });
      return;
    }

    const newColumnWidths = new Map(columnWidths);
    newColumnWidths.set(column.key, clampColumnWidth(nextWidth, column));
    flushSync(() => onColumnWidthsChange(newColumnWidths));
  }

  return { gridTemplateColumns, handleColumnResize } as const;
}

function measureColumnWidth(gridRef: React.RefObject<HTMLDivElement | null>, key: string) {
  const selector = `[data-measuring-cell-key="${CSS.escape(key)}"]`;
  return gridRef.current?.querySelector(selector)?.getBoundingClientRect().width;
}

export function measureAllColumnWidths(gridRef: React.RefObject<HTMLDivElement | null>): Map<string, number> {
  const widths = new Map<string, number>();
  const cells = gridRef.current?.querySelectorAll<HTMLElement>('[data-measuring-cell-key]');
  if (cells) {
    for (const cell of cells) {
      const key = cell.dataset.measuringCellKey;
      if (key) widths.set(key, cell.getBoundingClientRect().width);
    }
  }
  return widths;
}

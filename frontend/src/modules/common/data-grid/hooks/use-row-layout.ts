// review:unreviewed

import { type RefObject, useLayoutEffect, useState } from 'react';
import { useMeasuredRowHeights } from '~/modules/common/data-grid/hooks/use-measured-row-heights';
import { useViewportRows } from '~/modules/common/data-grid/hooks/use-viewport-rows';
import { measureAllColumnWidths } from '~/modules/common/data-grid/measuring-cells';
import type { CalculatedColumn } from '~/modules/common/data-grid/types';
import { computeWrapTextRowHeight, hasWrapTextColumns } from '~/modules/common/data-grid/utils/wrap-text-utils';

/** A header over taller rows stays this tall, in px. */
const maxHeaderRowHeight = 52;

const emptyColumnWidths: ReadonlyMap<string, number> = new Map();

/** Ignores sub-pixel jitter to skip redundant state updates. */
function sameColumnWidths(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, width] of a) {
    const other = b.get(key);
    if (other === undefined || Math.abs(other - width) > 0.5) return false;
  }
  return true;
}

interface RowLayoutArgs<TRow> {
  gridRef: RefObject<HTMLDivElement | null>;
  rows: readonly TRow[];
  rowKeyGetter: (row: TRow) => string;
  columns: readonly CalculatedColumn<TRow>[];
  /** In px, before the mobile scale. */
  rowHeight: number;
  isMobile: boolean;
  hideHeader: boolean | undefined;
  /** Loading rows drawn while `rows` is empty. */
  pendingRows: number;
  enableVirtualization: boolean;
  viewportHeight: number;
  scrollTop: number;
  measured: boolean;
}

/** Row heights, the render window and the grid's row tracks: the header, then the rows or the pending rows. */
export function useRowLayout<TRow>({
  gridRef,
  rows,
  rowKeyGetter,
  columns,
  rowHeight,
  isMobile,
  hideHeader,
  pendingRows,
  enableVirtualization,
  viewportHeight,
  scrollTop,
  measured,
}: RowLayoutArgs<TRow>) {
  const headerRowHeight = hideHeader ? 0 : Math.min(rowHeight, maxHeaderRowHeight);
  // Mobile rows scale up for touch targets.
  const baseRowHeight = rowHeight * (isMobile ? 1.2 : 1);

  // Measuring cells give flex-resolved widths, which keep wrapped-row estimates in step with resizing.
  const [renderedColumnWidths, setRenderedColumnWidths] = useState<ReadonlyMap<string, number>>(emptyColumnWidths);
  const wrapTextEnabled = hasWrapTextColumns(columns);
  useLayoutEffect(() => {
    if (!wrapTextEnabled) return;
    const grid = gridRef.current;
    const remeasure = () => {
      const next = measureAllColumnWidths(grid);
      setRenderedColumnWidths((prev) => (sameColumnWidths(prev, next) ? prev : next));
    };
    remeasure();
    if (!grid || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(remeasure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [wrapTextEnabled, columns, gridRef]);

  const getRenderedWidth = (column: CalculatedColumn<TRow>) =>
    renderedColumnWidths.get(column.key) ?? (typeof column.width === 'number' ? column.width : column.minWidth);
  // Only wrapping text makes a row's height an estimate.
  const rowHeightEstimate = wrapTextEnabled ? (row: TRow) => computeWrapTextRowHeight(baseRowHeight, columns, row, getRenderedWidth) : baseRowHeight;

  const getMeasuredHeight = useMeasuredRowHeights({
    gridRef,
    rows,
    rowHeight: rowHeightEstimate,
    // Only an estimated height can be wrong, and without virtualization every row is rendered
    enabled: enableVirtualization && wrapTextEnabled,
    getRowKey: rowKeyGetter,
    // Not the estimate or columns themselves: a caller passing columns inline would reset the cache on every render
    resetKeys: [renderedColumnWidths, baseRowHeight],
  });

  const clientHeight = viewportHeight - headerRowHeight;
  const viewportRows = useViewportRows({
    rows,
    rowHeight: rowHeightEstimate,
    clientHeight,
    scrollTop,
    enableVirtualization,
    measured,
    getMeasuredHeight,
  });

  // Without the space, `35pxrepeat(...)` is invalid CSS and the browser drops every row track.
  const templateRows =
    rows.length > 0
      ? `${headerRowHeight}px ${viewportRows.gridTemplateRows}`
      : pendingRows > 0
        ? `${headerRowHeight}px repeat(${pendingRows}, ${baseRowHeight}px)`
        : `${headerRowHeight}px`;

  return { ...viewportRows, headerRowHeight, clientHeight, templateRows };
}

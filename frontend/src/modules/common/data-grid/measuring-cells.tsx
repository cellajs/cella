// review:unreviewed

import type { RefObject } from 'react';
import type { CalculatedColumn } from '~/modules/common/data-grid/types';

export const renderMeasuringCells = <TRow,>(viewportColumns: readonly CalculatedColumn<TRow>[]) =>
  viewportColumns.map(({ key, idx, minWidth, maxWidth }) => (
    <div
      key={key}
      className="invisible [contain:strict]"
      style={{ gridColumnStart: idx + 1, gridRow: 1, minWidth, maxWidth }}
      data-measuring-cell-key={key}
    />
  ));

export function measureColumnWidth(gridRef: RefObject<HTMLDivElement | null>, key: string) {
  const selector = `[data-measuring-cell-key="${CSS.escape(key)}"]`;
  return gridRef.current?.querySelector(selector)?.getBoundingClientRect().width;
}

export function measureAllColumnWidths(grid: HTMLDivElement | null): Map<string, number> {
  const widths = new Map<string, number>();
  for (const cell of grid?.querySelectorAll<HTMLElement>('[data-measuring-cell-key]') ?? []) {
    const key = cell.dataset.measuringCellKey;
    if (key) widths.set(key, cell.getBoundingClientRect().width);
  }
  return widths;
}

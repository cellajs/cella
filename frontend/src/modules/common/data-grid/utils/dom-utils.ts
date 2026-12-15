// review:unreviewed

import type { RefObject } from 'react';

/** Re-resolves the cell by grid position on each read: a cell element unmounts when its row leaves the render window. */
export function liveCellRef(cell: HTMLElement | null): RefObject<HTMLElement | null> {
  const grid = cell?.closest<HTMLElement>('[role="grid"], [role="treegrid"]') ?? null;
  const rowIndex = cell?.closest('[role="row"]')?.getAttribute('aria-rowindex');
  const colIndex = cell?.getAttribute('aria-colindex');

  return {
    get current() {
      if (!grid || !rowIndex || !colIndex) return null;
      return grid.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${rowIndex}"] [role="gridcell"][aria-colindex="${colIndex}"]`);
    },
  };
}

// review:unreviewed

import { type RefObject, useEffect, useRef } from 'react';
import type { RenderEditCellProps } from '../types';

/** Keeps the cell content visible while edit mode lasts, which is a single frame. */
export const externalEditorOptions = { editorType: 'text', displayCellContent: true, commitOnOutsideClick: false } as const;

interface Props<TRow> extends Pick<RenderEditCellProps<TRow>, 'onClose'> {
  /** Receives the grid cell, to which the sheet or dialog returns focus. */
  open: (cell: HTMLElement | null) => void;
}

/** Opens a sheet or dialog editor and leaves edit mode at once: the editor persists its own changes. */
export function RenderExternalEditor<TRow>({ open, onClose }: Props<TRow>) {
  const probeRef = useRef<HTMLSpanElement>(null);

  // Runs once per edit-mode entry.
  useEffect(() => {
    open(probeRef.current?.closest<HTMLElement>('[role="gridcell"]') ?? null);
    onClose();
  }, []);

  return <span ref={probeRef} aria-hidden className="hidden" />;
}

/** Re-resolves the cell by grid position on each read: the cell passed to `open` unmounts when edit mode ends. */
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

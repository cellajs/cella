// review:unreviewed

import { createContext, useEffect, useState } from 'react';
import { Tooltip, TooltipContent, tooltipDelayMs, tooltipTimeoutMs } from '~/modules/ui/tooltip';

/** True inside a `DataTable`, whose `GridTooltip` shows a `data-tooltip-content` in place of a tooltip of its own. */
export const GridTooltipContext = createContext(false);

// A header that `useStickyHeader` fixed to the top has a sticky bar above it: its tooltip opens below.
const sideOf = (cell: HTMLElement) => {
  if (cell.getAttribute('role') !== 'columnheader') return 'right';
  return cell.style.position === 'fixed' ? 'bottom' : 'top';
};

/** Shows a cell's or header's `data-tooltip-content` from listeners on the grid: a hover renders this tooltip alone, never the grid. */
export function GridTooltip({ grid }: { grid: HTMLElement | null }) {
  const [shown, setShown] = useState<{ cell: HTMLElement; text: string } | null>(null);

  useEffect(() => {
    if (!grid) return;
    const listeners = new AbortController();
    // A tap fires compatibility mousemoves: hover counts only for a pointer that can hover.
    const hoverQuery = window.matchMedia('(hover: hover)');
    let openTimeout: number | undefined;
    let shownCell: HTMLElement | null = null;
    let lastHiddenAt = 0;
    let observer: MutationObserver | undefined;

    const clear = () => {
      clearTimeout(openTimeout);
      if (shownCell) lastHiddenAt = Date.now();
      shownCell = null;
      observer?.disconnect();
      setShown(null);
    };

    const show = (cell: HTMLElement) => {
      const text = cell.dataset.tooltipContent;
      if (!text) return;
      shownCell = cell;
      setShown({ cell, text });

      // A grid render can recycle the cell with new content or remove it: follow the cell or clear the tooltip.
      observer?.disconnect();
      observer = new MutationObserver(() => {
        const newText = cell.dataset.tooltipContent;
        if (!cell.isConnected || !newText) return clear();
        setShown((current) => (current?.text === newText ? current : { cell, text: newText }));
      });
      observer.observe(cell, { attributes: true, attributeFilter: ['data-tooltip-content'] });
      observer.observe(grid, { childList: true, subtree: true });
    };

    // `data-tooltip="slim"` qualifies only while a header shows its icon in place of its name.
    const resolveTooltipCell = (target: EventTarget | null): HTMLElement | null => {
      const cell = target instanceof Element ? target.closest<HTMLElement>('[data-tooltip]') : null;
      if (!cell) return null;
      if (cell.dataset.tooltip === 'compact' && !cell.closest('[data-is-compact="true"]')) return null;
      if (cell.dataset.tooltip === 'slim' && !cell.querySelector('[data-slim-icon]')?.getClientRects().length) return null;
      return cell;
    };

    const handleMouseMove = (event: MouseEvent) => {
      if (!hoverQuery.matches) return;
      const cell = resolveTooltipCell(event.target);
      if (!cell) return clear();
      if (shownCell === cell) return;

      clearTimeout(openTimeout);
      const skipDelay = shownCell !== null || Date.now() - lastHiddenAt < tooltipTimeoutMs;
      if (skipDelay) show(cell);
      else openTimeout = window.setTimeout(() => show(cell), tooltipDelayMs);
    };

    // Deferred: this press closes the tooltip alone, the next one the layer below.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && shownCell) window.setTimeout(clear);
    };

    const handleFocus = (event: FocusEvent) => {
      const cell = resolveTooltipCell(event.target);
      if (cell) show(cell);
    };

    const { signal } = listeners;
    grid.addEventListener('mousemove', handleMouseMove, { signal });
    grid.addEventListener('mouseleave', clear, { signal });
    grid.addEventListener('focusin', handleFocus, { signal });
    grid.addEventListener('focusout', clear, { signal });
    window.addEventListener('keydown', handleKeyDown, { capture: true, signal });
    // Captured: a scroll does not bubble. A scroll of an ancestor moves the tooltip with its cell.
    grid.addEventListener('scroll', clear, { capture: true, passive: true, signal });

    return () => {
      listeners.abort();
      clear();
    };
  }, [grid]);

  if (!shown) return null;

  return (
    <Tooltip open>
      <TooltipContent anchor={shown.cell} side={sideOf(shown.cell)} sideOffset={4} className="pointer-events-none">
        {shown.text}
      </TooltipContent>
    </Tooltip>
  );
}

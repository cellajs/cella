// review:unreviewed

import { createContext, useEffect, useState } from 'react';
import { Tooltip, TooltipContent, tooltipDelayMs, tooltipTimeoutMs } from '~/modules/ui/tooltip';
import { findCutTextIn } from '~/utils/cut-text';

/** True inside a `DataTable`, whose `GridTooltip` shows a `data-tooltip-content` in place of a tooltip of its own. */
export const GridTooltipContext = createContext(false);

interface Hint {
  trigger: HTMLElement;
  text: string;
}

/**
 * The one tooltip of a table, below what it explains: a `data-tooltip-content`, else the text a cell or header cuts.
 * It listens on the grid: a hover or an arrow key renders this tooltip alone, never the grid.
 */
export function GridTooltip({ grid }: { grid: HTMLElement | null }) {
  const [shown, setShown] = useState<Hint | null>(null);

  useEffect(() => {
    if (!grid) return;
    const listeners = new AbortController();
    // A tap fires compatibility mousemoves: hover counts only for a pointer that can hover.
    const hoverQuery = window.matchMedia('(hover: hover)');
    let openTimeout: number | undefined;
    let hovered: Element | null = null;
    let isShown = false;
    let lastHiddenAt = 0;
    let observer: MutationObserver | undefined;

    const clear = () => {
      clearTimeout(openTimeout);
      if (isShown) lastHiddenAt = Date.now();
      isShown = false;
      observer?.disconnect();
      setShown(null);
    };

    const leave = () => {
      hovered = null;
      clear();
    };

    const show = (hint: Hint | null) => {
      if (!hint) return;
      const { trigger } = hint;
      isShown = true;
      setShown(hint);

      // A grid render can recycle the cell with new content or remove it: follow the cell or clear the tooltip.
      observer?.disconnect();
      observer = new MutationObserver(() => {
        const text = 'tooltip' in trigger.dataset ? trigger.dataset.tooltipContent : hint.text;
        if (!trigger.isConnected || !text) return clear();
        setShown((current) => (current?.text === text ? current : { trigger, text }));
      });
      observer.observe(trigger, { attributes: true, attributeFilter: ['data-tooltip-content'] });
      observer.observe(grid, { childList: true, subtree: true });
    };

    // The hint is looked up only once it opens: finding cut text measures every element of the cell
    const showAfterDelay = (target: Element, byKeyboard: boolean) => {
      const open = () => show(findHint(target, byKeyboard));
      if (Date.now() - lastHiddenAt < tooltipTimeoutMs) open();
      else openTimeout = window.setTimeout(open, tooltipDelayMs);
    };

    const handleMouseMove = (event: MouseEvent) => {
      if (!hoverQuery.matches) return;
      const target = event.target instanceof Element ? event.target.closest('[data-tooltip], .dg-cell') : null;
      if (target === hovered) return;
      clear();
      hovered = target;
      if (target) showAfterDelay(target, false);
    };

    // Deferred: this press closes the tooltip alone, the next one the layer below.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isShown) window.setTimeout(clear);
    };

    const handleFocus = ({ target }: FocusEvent) => {
      if (!(target instanceof Element)) return;
      if (target.closest('[data-tooltip]')) show(findHint(target, false));
      else if (target.matches(':focus-visible')) showAfterDelay(target, true);
    };

    const { signal } = listeners;
    grid.addEventListener('mousemove', handleMouseMove, { signal });
    grid.addEventListener('mouseleave', leave, { signal });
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

  const { trigger, text } = shown;
  return (
    <Tooltip open>
      <TooltipContent
        anchor={{ contextElement: trigger, getBoundingClientRect: () => contentBox(trigger) }}
        side="bottom"
        sideOffset={4}
        className="pointer-events-none"
      >
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

/** What the target leaves out. The keyboard lands on the cell, so its focus also finds a tooltip inside it. */
function findHint(target: Element, byKeyboard: boolean): Hint | null {
  const cell = target.closest<HTMLElement>('.dg-cell');
  const trigger = target.closest<HTMLElement>('[data-tooltip]') ?? (byKeyboard ? cell?.querySelector<HTMLElement>('[data-tooltip]') : null);
  const ownText = trigger && opens(trigger) && trigger.dataset.tooltipContent;
  if (ownText) return { trigger, text: ownText };

  const cut = cell && findCutTextIn(cell);
  return cut?.text ? { trigger: cut.element, text: cut.text } : null;
}

/** `compact` opens only in a compact table, `slim` only while a header shows its icon in place of its name. */
function opens(trigger: HTMLElement) {
  if (trigger.dataset.tooltip === 'compact') return trigger.closest('[data-is-compact="true"]') !== null;
  if (trigger.dataset.tooltip === 'slim') return !!slimIcon(trigger)?.getBoundingClientRect().width;
  return true;
}

const slimIcon = (trigger: HTMLElement) => trigger.querySelector('[data-slim-icon]');

/** The text or icon of a trigger, within its box: a button that fills its cell has its tooltip at its icon, not at the cell's edge. */
function contentBox(trigger: HTMLElement) {
  const icon = slimIcon(trigger);
  if (icon) return icon.getBoundingClientRect();

  const range = document.createRange();
  range.selectNodeContents(trigger);
  const content = range.getBoundingClientRect();
  const box = trigger.getBoundingClientRect();
  const left = Math.max(content.left, box.left);
  const top = Math.max(content.top, box.top);
  return new DOMRect(left, top, Math.min(content.right, box.right) - left, Math.min(content.bottom, box.bottom) - top);
}

// review:reviewed by:flipvanhaaren (2026-12-12, 97b435ea)

import { useRef } from 'react';
import { useEventListener } from '~/hooks/use-event-listener';

// Elements that explain themselves on hover; `PopoverTrigger` sets data-open-on-hover, since Base UI marks none
const ownHoverText = '[title], [data-tooltip="true"], [data-slot="tooltip-trigger"], [data-slot="hover-card-trigger"], [data-open-on-hover]';

const isCut = (element: Element) => {
  const style = getComputedStyle(element);
  if (style.textOverflow === 'ellipsis' && element.scrollWidth > element.clientWidth) return true;
  return style.webkitLineClamp !== 'none' && element.scrollHeight > element.clientHeight;
};

const findCutText = (target: Element) => {
  // A middle cut splits its text over two boxes: the whole text sits on their parent (MiddleCut)
  const middleCut = target.closest<HTMLElement>('[data-whole-text]');
  if (middleCut) return [...middleCut.children].some(isCut) ? { element: middleCut, text: middleCut.dataset.wholeText } : null;

  for (let element = target.closest<HTMLElement>('*:not(svg, svg *)'); element; element = element.parentElement) {
    // biome-ignore lint/performance/useDomNodeTextContent: the title repeats the rendered text, without visually hidden parts
    if (isCut(element)) return { element, text: element.innerText.trim() };
  }
  return null;
};

/** Titles cut text on hover only: a recycled table row or a box that widened keeps no outdated title. */
export function useCutTextTitle() {
  const titledRef = useRef<HTMLElement | null>(null);

  useEventListener(
    'mouseover',
    ({ target }) => {
      titledRef.current?.removeAttribute('title');
      titledRef.current = null;
      if (!(target instanceof Element) || target.closest(ownHoverText)) return;

      const cut = findCutText(target);
      if (!cut?.text) return;
      cut.element.title = cut.text;
      titledRef.current = cut.element;
    },
    { capture: true },
  );
}

// review:reviewed by:flipvanhaaren (2026-12-12, 97b435ea)

import { findCutText } from '~/utils/cut-text';

// What explains itself on hover: a table does (`GridTooltip`), and `PopoverTrigger` sets data-open-on-hover, since Base UI marks none
const ownHoverText = '.dg, [title], [data-slot="tooltip-trigger"], [data-slot="hover-card-trigger"], [data-open-on-hover]';

/** Titles cut text on hover only: a recycled table row or a box that widened keeps no outdated title. */
export function initCutTextTitle() {
  let titled: HTMLElement | null = null;

  window.addEventListener(
    'mouseover',
    ({ target }) => {
      titled?.removeAttribute('title');
      titled = null;
      if (!(target instanceof Element) || target.closest(ownHoverText)) return;

      const cut = findCutText(target);
      if (!cut?.text) return;
      cut.element.title = cut.text;
      titled = cut.element;
    },
    { capture: true },
  );
}

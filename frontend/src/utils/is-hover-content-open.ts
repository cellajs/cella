// review:reviewed by:flipvanhaaren (2026-12-12, d68eba08)

/** While this is true, Escape closes the tooltip or hover card, not the overlay around it (WCAG 1.4.13). A phone hides its tooltips. */
export const isHoverContentOpen = () =>
  [...document.querySelectorAll('[data-slot="tooltip-content"], [data-slot="hover-card-content"]')].some((element) => element.checkVisibility());

// review status:unreviewed

/** While this is true, Escape closes the tooltip or hover card, not the sheet or dialog around it (WCAG 1.4.13). */
export const isHoverContentOpen = () => !!document.querySelector('[data-slot="tooltip-content"], [data-slot="hover-card-content"]');

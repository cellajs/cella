// review status:unreviewed

/** The sheet layer around `element`. Sheets cover the page's floating layers: sheet content portals its own here. */
export const sheetLayerOf = (element: Element | null | undefined) => element?.closest<HTMLElement>('[data-sheet-layer]') ?? null;

// review status:unreviewed

/** A ref callback with a stable reference: React calls it on mount, not on each rerender. */
export const focusOnMount = (node: HTMLElement | null) => node?.focus();

// review:flipvanhaaren status:reviewed (2026-12-12, deb6b966)

/** A ref callback with a stable reference: React calls it on mount, not on each rerender. */
export const focusOnMount = (node: HTMLElement | null) => node?.focus();

// review:flipvanhaaren status:reviewed (2026-12-12, 89c2b3ab)

/** The last focused button, which overlay stores set before they blur it, for focus restoration. */
export const fallbackContentRef: { current: HTMLButtonElement | HTMLAnchorElement | null } = { current: null };

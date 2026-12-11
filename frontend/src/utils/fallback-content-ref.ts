// review status:unreviewed

/** The last focused button, which overlay stores set before they blur it, for focus restoration. */
export const fallbackContentRef: { current: HTMLButtonElement | HTMLAnchorElement | null } = { current: null };

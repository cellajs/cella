// review:reviewed by:flipvanhaaren (2026-12-12, 23401caf)

/** For code outside render, read at each call: the setting can change at runtime. */
export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const scrollBehavior = (): ScrollBehavior => (prefersReducedMotion() ? 'instant' : 'smooth');

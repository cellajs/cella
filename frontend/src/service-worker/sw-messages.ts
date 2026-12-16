// review:reviewed by:flipvanhaaren (2026-12-16, f0c93904)

/** The `type` of each message a page posts to the service worker; Serwist handles `skipWaiting` itself. */
export const swMessage = { skipWaiting: 'SKIP_WAITING', getReleases: 'GET_RELEASES' } as const;

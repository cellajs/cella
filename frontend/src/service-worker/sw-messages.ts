// review:reviewed by:flipvanhaaren (2026-12-16, f0c93904)

/** Message `type` values sent from browser tabs to the service worker; Serwist handles `skipWaiting`. */
export const swMessage = { skipWaiting: 'SKIP_WAITING', getReleases: 'GET_RELEASES' } as const;

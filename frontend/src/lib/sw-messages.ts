// review:unreviewed

/** The `type` of each message a page posts to the service worker; Serwist handles `skipWaiting` itself. */
export const swMessage = { skipWaiting: 'SKIP_WAITING', getReleases: 'GET_RELEASES' } as const;

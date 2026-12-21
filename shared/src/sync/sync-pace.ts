// review:unreviewed

/** The `readLimiter` rate limit of a GET route without a limiter of its own: `points` reads per `duration` seconds. */
export const readRateLimit = { points: 1000, duration: 300 };

/** Fraction of the read rate limit reserved for user-initiated requests ahead of background warm-up and active lanes. */
export const userReadFraction = 0.3;

/** How long after a change frame the client reads a lane on its background tier, in ms. */
export const backgroundTierMs = { min: 2_000, max: 30_000 };

/** The time between two pings of the stream, in ms. */
export const streamPingMs = 30_000;

/** The largest page a list returns and the size of a range fetch: a larger `maxPageSize` coerces down to it. */
export const pageSizeCap = 1000;

/** Max updates per batch update request; the route rejects larger batches, and the client splits them. */
export const batchUpdateMax = 50;

/** The most ids one batch delete carries unless its route sets another maximum: the client splits a longer delete. */
export const batchDeleteMax = 50;

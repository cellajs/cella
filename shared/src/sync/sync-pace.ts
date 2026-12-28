// review:unreviewed

/** Fraction of the read rate limit reserved for user-initiated requests ahead of background warm-up and active lanes. */
export const userReadFraction = 0.3;

/** How long after a change frame the client reads a lane on its background tier, in ms. */
export const backgroundTierMs = { min: 2_000, max: 30_000 };

/** The time between two pings of the stream, in ms. */
export const streamPingMs = 30_000;

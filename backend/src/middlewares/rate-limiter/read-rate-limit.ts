// review:unreviewed

/** The limit of `readLimiter`: `points` reads per `duration` seconds. Clients read it from the `RateLimit-Policy` header. */
export const readRateLimit = { points: 1000, duration: 300 };

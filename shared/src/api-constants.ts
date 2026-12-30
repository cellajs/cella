// review:unreviewed

/** Carries a release id: a service's on `/health`, the API's on every response, and on requests from an updatable page. */
export const releaseHeader = 'X-App-Version';

/** Carries the id the API generates for each request, which its log lines and its trace share. */
export const requestIdHeader = 'X-Request-Id';

/** Holds the embedded session's token; even empty, the header makes the API read the embedded session and no other. */
export const embeddedSessionHeader = 'X-Embedded-Session';

/** The same token as a query parameter, for a transport that sets no header of its own: the event stream. */
export const embeddedSessionParam = 'embeddedSession';

/** The address fragment key for the one-use code a finished LTI launch hands the embedded page. */
export const embeddedHandoffKey = 'handoff';

/** Marks a request of an embedded page out of view, such as one its LTI platform loads ahead: the person is not using the app. */
export const pageHiddenHeader = 'X-Page-Hidden';

/** The largest page a list returns and the size of a range fetch: a larger `maxPageSize` coerces down to it. */
export const pageSizeCap = 1000;

/** Max rows per batch create request of a product; the route rejects larger batches. */
export const batchCreateMax = 50;

/** Max updates per batch update request; the route rejects larger batches, and the client splits them. */
export const batchUpdateMax = 50;

/** The most ids one batch delete carries unless its route sets another maximum: the client splits a longer delete. */
export const batchDeleteMax = 50;

/** Max addresses per invite or invite check request; the route rejects larger batches, and the client splits them. */
export const inviteBatchMax = 50;

/** Max files per presign request; the route rejects larger batches, and the client splits them. */
export const presignBatchMax = 50;

/** Max product ids per seen request; the route rejects larger batches, and the client splits them. */
export const seenBatchMax = 500;

/** Fraction of the read rate limit reserved for user-initiated requests ahead of background warm-up and active lanes. */
export const userReadFraction = 0.3;

/** The time between two pings of the stream, in ms. */
export const streamPingMs = 30_000;

/** COSE ids of EdDSA, ES256 and RS256 (WebAuthn §5.4), the only algorithms the server accepts (§7.1 step 20). */
export const passkeyAlgorithms = [-8, -7, -257] as const;

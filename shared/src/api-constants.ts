// review:unreviewed

/** Carries a release id: a service's on `/health`, the API's on every response, and on requests from an updatable page. */
export const releaseHeader = 'X-App-Version';

/** Carries the id the API generates for each request, which its log lines and its trace share. */
export const requestIdHeader = 'X-Request-Id';

/** The largest page a list returns and the size of a range fetch: a larger `maxPageSize` coerces down to it. */
export const pageSizeCap = 1000;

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

/** COSE ids of EdDSA, ES256 and RS256 (WebAuthn §5.4), the only algorithms the server accepts (§7.1 step 20). */
export const passkeyAlgorithms = [-8, -7, -257] as const;

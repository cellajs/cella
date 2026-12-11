// review status:unreviewed

/** COSE ids of EdDSA, ES256 and RS256 (WebAuthn §5.4), the only algorithms the server accepts (§7.1 step 20). */
export const passkeyAlgorithms = [-8, -7, -257] as const;

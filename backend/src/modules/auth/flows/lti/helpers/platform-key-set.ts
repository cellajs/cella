// review:unreviewed

import { compactVerify, createLocalJWKSet, decodeJwt, decodeProtectedHeader } from 'jose';
import { loadLtiKeySet } from '#/lib/lti-key-set';
import type { LtiConnection } from '#/modules/connections/connections-db';

/**
 * The header and claims of a `token` the platform of `connection` signed with RS256 and a key from its configured key
 * set. The `kid` read ahead of the check only picks the key, and the claims are decoded once the signature holds.
 * @returns Undefined for a signature, algorithm or key that fails.
 * @throws AppError 400 `outbound_request_failed` when the key set cannot be fetched, and what `guardedFetch` throws.
 */
export const verifyPlatformSignedToken = async (token: string, connection: LtiConnection) => {
  const signer = { id: connection.id, jwksUri: connection.config.jwksUri, meta: { connectionId: connection.id } };
  const keySet = await loadLtiKeySet(signer, decodeProtectedHeader(token).kid);
  try {
    const { protectedHeader } = await compactVerify(token, createLocalJWKSet(keySet), { algorithms: ['RS256'] });
    return { header: protectedHeader, claims: decodeJwt(token) };
  } catch {
    return undefined;
  }
};

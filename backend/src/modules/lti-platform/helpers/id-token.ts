// review status:unreviewed

import { type JWTPayload, SignJWT } from 'jose';
import { currentSigningKey } from '#/modules/oauth-server/keystore';

/** How long an LTI tool may take to receive a launch's ID token. */
const idTokenLifetimeSeconds = 5 * 60;

/** Signs a launch's ID token with the keystore's current key: the key set the issuer publishes verifies the token. */
export async function signLtiIdToken(claims: JWTPayload): Promise<string> {
  const { kid, key } = await currentSigningKey();
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
    .setIssuedAt()
    .setExpirationTime(`${idTokenLifetimeSeconds}s`)
    .sign(key);
}

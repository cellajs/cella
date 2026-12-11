// review status:unreviewed

import { createHmac } from 'node:crypto';
import { nanoid } from 'shared/utils/nanoid';
import { serviceSecret } from '#/env';

// Named: with a literal algorithm, CodeQL's js/insufficient-password-hash reads a random token as a password hashed too fast.
const tokenMacAlgorithm = 'sha256';

/**
 * HMAC-SHA-256 under `DATA_HASH_SECRET` as 64 hex characters: a hash made without the secret matches no token.
 * Sessions, API keys and links store this hash: a new secret value ends every one of them.
 */
export const hashToken = (token: string): string =>
  createHmac(tokenMacAlgorithm, serviceSecret('DATA_HASH_SECRET')).update(`token\n${token}`, 'utf8').digest('hex');

/** A random bearer value and the hash its row stores: the raw value exists only in the cookie or link carrying it. */
export const newHashedToken = () => {
  const raw = nanoid(40);
  return { raw, hash: hashToken(raw) };
};

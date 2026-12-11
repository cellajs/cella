// review status:unreviewed

import { type VerifyYjsTokenResult, verifyYjsToken, yjsTokenVerifyKey } from 'shared/documents/yjs-token';
import { env } from '../env';

const verifyKey = yjsTokenVerifyKey(env.YJS_TOKEN_PUBLIC_KEY);

/** Verifies and decodes a Yjs token the backend signed, with its public key only. */
export function verifyToken(token: string): VerifyYjsTokenResult {
  return verifyYjsToken(token, verifyKey);
}

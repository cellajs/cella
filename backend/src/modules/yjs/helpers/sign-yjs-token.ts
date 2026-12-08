import type { KeyObject } from 'node:crypto';
import { yjsTokenTtlMs } from 'shared/documents/yjs-protocol';
import { signYjsToken as signToken, type YjsTokenPayload, yjsTokenSigningKey } from 'shared/documents/yjs-token';
import type { UserId } from '#/db/utils/ids';
import { serviceSecret } from '#/env';

let signingKey: KeyObject | undefined;

/**
 * Ed25519-signed token naming the entity the user may edit and its scope, so the relay verifies access without a backend
 * call and cannot mint one.
 */
export function signYjsToken(params: Omit<YjsTokenPayload, 'exp' | 'userId'> & { userId: UserId }): string {
  signingKey ??= yjsTokenSigningKey(serviceSecret('YJS_TOKEN_PRIVATE_KEY'));
  return signToken(params, signingKey, yjsTokenTtlMs);
}

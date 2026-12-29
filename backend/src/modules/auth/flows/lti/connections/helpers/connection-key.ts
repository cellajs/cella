// review:unreviewed

import { z } from '@hono/zod-openapi';
import { calculateJwkThumbprint, exportJWK, generateKeyPair, importJWK, type JWK } from 'jose';
import { isRecord } from 'shared/utils/as-record';
import type { ConnectionModel } from '#/modules/connections/connections-db';
import { decryptData, encryptData, reencryptData } from '#/utils/data-encryption';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

const alg = 'RS256';

/** How old a connection's newest key grows before a rotation publishes the next key beside it. */
export const keyRotationPeriod = new TimeSpan(90, 'd');

/** How long a next key is published before it signs, and the old key after: far beyond the 5-minute key set cache. */
export const keyOverlap = new TimeSpan(7, 'd');

/** Per connection: a private key copied onto another row fails to decrypt and reads as no key. */
const encryptionPurpose = (connectionId: string) => `lti-connection-key:${connectionId}`;

type KeyHolder = Pick<ConnectionModel, 'id' | 'privateJwk'>;

/**
 * A private JWK with `kid`, `alg` and `use`, generated and published at `generatedAt`, an ISO 8601 moment in UTC.
 * The JWK's members are checked where they are read.
 */
const connectionKeySchema = z.object({ jwk: z.custom<JWK>(isRecord), generatedAt: z.string() });
type ConnectionKey = z.infer<typeof connectionKeySchema>;

const encryptKeys = (connectionId: string, keys: ConnectionKey[]) => encryptData(JSON.stringify(keys), encryptionPurpose(connectionId));

/** A new RS256 key, encrypted for `connections.privateJwk`; each connection signs with its own key. */
export const generateConnectionKey = async (connectionId: string) => encryptKeys(connectionId, [await newKey()]);

async function newKey(): Promise<ConnectionKey> {
  const { privateKey } = await generateKeyPair(alg, { extractable: true });
  const jwk = await exportJWK(privateKey);
  return { jwk: { ...jwk, kid: await calculateJwkThumbprint(jwk), alg, use: 'sig' }, generatedAt: getIsoDate() };
}

/**
 * Encrypts a connection's stored keys again under the first data key.
 * @returns Null when the first key already decrypts them, or the connection holds none.
 * @throws When no listed data key decrypts them for its row.
 */
export const reencryptConnectionKeys = ({ id, privateJwk }: KeyHolder): string | null =>
  privateJwk ? reencryptData(privateJwk, encryptionPurpose(id)) : null;

const ageMs = ({ generatedAt }: ConnectionKey) => Date.now() - Date.parse(generatedAt);

/** The public halves of a connection's keys, for its key set; empty when no key decrypts. */
export const connectionPublicJwks = (connection: KeyHolder) =>
  keysOf(connection).flatMap(({ jwk: { kty, n, e, kid } }) =>
    kty === 'RSA' && n && e && kid ? [{ kty: 'RSA' as const, n, e, kid, alg: 'RS256' as const, use: 'sig' as const }] : [],
  );

/** A connection's keys, oldest first; empty, with an error logged, when they fail to decrypt for its row. */
function keysOf({ id, privateJwk }: KeyHolder): ConnectionKey[] {
  if (!privateJwk) return [];
  try {
    return z.array(connectionKeySchema).parse(JSON.parse(decryptData(privateJwk, encryptionPurpose(id))));
  } catch (err) {
    log.error('LTI connection key does not decrypt', { connectionId: id, err });
    return [];
  }
}

/** A private key ready to sign, with the `kid` its key set publishes it under. */
export interface SigningKey {
  kid: string;
  key: Awaited<ReturnType<typeof importJWK>>;
}

/** The key that signs now: the newest once published for `keyOverlap`, else the oldest; null when no key decrypts. */
export async function loadConnectionSigningKey(connection: KeyHolder): Promise<SigningKey | null> {
  const keys = keysOf(connection);
  const newest = keys.at(-1);
  const jwk = (newest && ageMs(newest) < keyOverlap.milliseconds() ? keys[0] : newest)?.jwk;
  return jwk?.kid ? { kid: jwk.kid, key: await importJWK(jwk, alg) } : null;
}

/**
 * A connection's keys one rotation step on: the replaced key goes once the newest has signed for `keyOverlap`.
 * @returns Null when no step is due, and when no key decrypts.
 */
export async function advanceConnectionKeys(connection: KeyHolder) {
  const keys = keysOf(connection);
  const newest = keys.at(-1);
  if (!newest) return null;
  const kept = keys.length > 1 && ageMs(newest) >= 2 * keyOverlap.milliseconds() ? [newest] : keys;
  const rotated = kept.length === 1 && ageMs(newest) >= keyRotationPeriod.milliseconds() ? [...kept, await newKey()] : kept;
  return rotated === keys ? null : encryptKeys(connection.id, rotated);
}

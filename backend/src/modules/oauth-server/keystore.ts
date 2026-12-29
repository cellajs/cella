// review:unreviewed

import { createPrivateKey, createPublicKey } from 'node:crypto';
import { z } from '@hono/zod-openapi';
import { and, eq, lt } from 'drizzle-orm';
import { calculateJwkThumbprint, createLocalJWKSet, errors, exportJWK, generateKeyPair, importJWK, type JWK, type JWTVerifyGetKey } from 'jose';
import { baseDb, type DbOrTx } from '#/db/db';
import { takeAdvisoryLock } from '#/db/utils/advisory-lock';
import { type SigningKeyModel, signingKeysTable } from '#/modules/oauth-server/signing-keys-db';
import { decryptData, encryptData, reencryptData } from '#/utils/data-encryption';
import { isoDateAgo } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

const alg = 'RS256';
const encryptionPurpose = 'signing-key';
const storedJwkSchema = z.record(z.string(), z.unknown());
const verifyCacheMs = 5 * 60 * 1000;
/** Key publication lead/grace period (30d), exceeding the verify cache and 1h token TTL. */
const rotationPeriod = new TimeSpan(30, 'd');

let verifyCache: { at: number; keySet: ReturnType<typeof createLocalJWKSet> } | null = null;

/** Issues missing `current` and `next` signing keys; `next` is published before it signs (LTI §6.4). */
export async function issueMissingSigningKeys(): Promise<void> {
  const rows = await baseDb.select({ status: signingKeysTable.status }).from(signingKeysTable);
  const have = new Set(rows.map((row) => row.status));
  if (!have.has('current')) await issueSigningKey(baseDb, 'current');
  if (!have.has('next')) await issueSigningKey(baseDb, 'next');
}

async function issueSigningKey(db: DbOrTx, status: 'current' | 'next'): Promise<void> {
  const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
  const publicJwk = { ...(await exportJWK(publicKey)), alg, use: 'sig' };
  const kid = await calculateJwkThumbprint(publicJwk);
  const privateJwk = { ...(await exportJWK(privateKey)), kid, alg, use: 'sig' };
  // Concurrent startups race to issue; the unique status index keeps the first key.
  const inserted = await db
    .insert(signingKeysTable)
    .values({
      id: kid,
      alg,
      status,
      privateJwk: encryptData(JSON.stringify(privateJwk), encryptionPurpose),
    })
    .onConflictDoNothing()
    .returning({ id: signingKeysTable.id });
  if (inserted.length > 0) log.info('Signing key issued', { kid, status });
}

/**
 * Rotates the keys once `next` is older than the rotation period; concurrent calls rotate once.
 * @returns Whether this call rotated.
 */
export async function rotateSigningKeys(): Promise<boolean> {
  if (!(await rotationDue(baseDb))) return false;
  const rotated = await baseDb.transaction(async (tx) => {
    await takeAdvisoryLock({ var: { db: tx } }, 'signing_key_rotation');
    if (!(await rotationDue(tx))) return false;
    await tx.delete(signingKeysTable).where(eq(signingKeysTable.status, 'previous'));
    await tx.update(signingKeysTable).set({ status: 'previous' }).where(eq(signingKeysTable.status, 'current'));
    await tx.update(signingKeysTable).set({ status: 'current' }).where(eq(signingKeysTable.status, 'next'));
    await issueSigningKey(tx, 'next');
    return true;
  });
  if (rotated) verifyCache = null;
  return rotated;
}

async function rotationDue(db: DbOrTx): Promise<boolean> {
  const [next] = await db
    .select({ id: signingKeysTable.id })
    .from(signingKeysTable)
    .where(and(eq(signingKeysTable.status, 'next'), lt(signingKeysTable.createdAt, isoDateAgo(rotationPeriod))));
  return next !== undefined;
}

/**
 * Replaces each signing key an older data key encrypted by a copy under the first one, all or none.
 * A row is replaced, not updated: `private_jwk` is immutable.
 * @returns How many keys it replaced.
 * @throws When no listed data key decrypts a key.
 */
export async function reencryptSigningKeys(): Promise<number> {
  return baseDb.transaction(async (tx) => {
    await takeAdvisoryLock({ var: { db: tx } }, 'signing_key_rotation');
    let replaced = 0;
    for (const row of await tx.select().from(signingKeysTable)) {
      const privateJwk = reencryptData(row.privateJwk, encryptionPurpose);
      if (!privateJwk) continue;
      await tx.delete(signingKeysTable).where(eq(signingKeysTable.id, row.id));
      await tx.insert(signingKeysTable).values({ ...row, privateJwk });
      replaced++;
    }
    return replaced;
  });
}

/** Returns decrypted private JWKs ordered `current`, `next`, `previous`; only `current` signs. */
export async function findSigningJwks(): Promise<{ keys: JWK[] }> {
  const rows = await baseDb.select().from(signingKeysTable);
  const order: Record<SigningKeyModel['status'], number> = { current: 0, next: 1, previous: 2 };
  const keys = rows
    .sort((a, b) => order[a.status] - order[b.status])
    .map((row): JWK => storedJwkSchema.parse(JSON.parse(decryptData(row.privateJwk, encryptionPurpose))));
  return { keys };
}

/**
 * Imports the active RS256 signing key and its `kid`.
 * @throws Error if the keystore has no current signing key.
 */
export async function currentSigningKey() {
  const [current] = (await findSigningJwks()).keys;
  if (!current?.kid) throw new Error('currentSigningKey: the keystore holds no current signing key');
  return { kid: current.kid, key: await importJWK(current, alg) };
}

/** Returns the `kid` of the current signing key, or undefined if none exists. */
export async function currentSigningKeyId(): Promise<string | undefined> {
  const [key] = await baseDb.select({ id: signingKeysTable.id }).from(signingKeysTable).where(eq(signingKeysTable.status, 'current')).limit(1);
  return key?.id;
}

/** Returns a cached local JWKSet for verification, refreshing on `JWKSNoMatchingKey`. */
export async function getPublicJwkSet(): Promise<JWTVerifyGetKey> {
  const cached = verifyCache && Date.now() - verifyCache.at < verifyCacheMs ? verifyCache.keySet : null;
  const keySet = cached ?? (await readPublicJwkSet());
  return async (header, token) => {
    try {
      return await keySet(header, token);
    } catch (error) {
      if (!cached || !(error instanceof errors.JWKSNoMatchingKey)) throw error;
      return (await readPublicJwkSet())(header, token);
    }
  };
}

async function readPublicJwkSet(): Promise<ReturnType<typeof createLocalJWKSet>> {
  const { keys } = await findSigningJwks();
  // Deduplicate by `kid`; duplicate `kid` entries fail JWK verification.
  const keySet = createLocalJWKSet({ keys: [...new Map(keys.map((key) => [key.kid, publicHalf(key)])).values()] });
  verifyCache = { at: Date.now(), keySet };
  return keySet;
}

function publicHalf({ kid, alg, use, ...key }: JWK): JWK {
  return { ...createPublicKey(createPrivateKey({ key, format: 'jwk' })).export({ format: 'jwk' }), kid, alg, use };
}

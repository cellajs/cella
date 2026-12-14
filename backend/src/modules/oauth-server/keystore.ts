// review:unreviewed

import { createPrivateKey, createPublicKey } from 'node:crypto';
import { z } from '@hono/zod-openapi';
import { and, eq, lt, sql } from 'drizzle-orm';
import { calculateJwkThumbprint, createLocalJWKSet, errors, exportJWK, generateKeyPair, importJWK, type JWK, type JWTVerifyGetKey } from 'jose';
import { baseDb, type DbOrTx } from '#/db/db';
import { type SigningKeyModel, signingKeysTable } from '#/modules/oauth-server/signing-keys-db';
import { decryptData, encryptData } from '#/utils/data-encryption';
import { isoDateAgo } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

const alg = 'RS256';
const encryptionPurpose = 'signing-key';
/** A signing key row decrypted: a private JWK whose members `importJWK` and `publicHalf` read. */
const storedJwkSchema = z.record(z.string(), z.unknown());
const verifyCacheMs = 5 * 60 * 1000;
/** A key is published this long before it signs and after it stops: far beyond the verify cache and one-hour tokens. */
const rotationPeriod = new TimeSpan(30, 'd');

let verifyCache: { at: number; keySet: ReturnType<typeof createLocalJWKSet> } | null = null;

async function mintKey(db: DbOrTx, status: 'current' | 'next'): Promise<void> {
  const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
  const publicJwk = { ...(await exportJWK(publicKey)), alg, use: 'sig' };
  const kid = await calculateJwkThumbprint(publicJwk);
  const privateJwk = { ...(await exportJWK(privateKey)), kid, alg, use: 'sig' };
  // Two processes booting at once both mint: the one-per-status unique index keeps the first key and skips the second.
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
  if (inserted.length > 0) log.info('Signing key minted', { kid, status });
}

/** Mints a missing `current` or `next` key; `next` is public before it ever signs (LTI §6.4, Canvas's rule). */
export async function mintMissingSigningKeys(): Promise<void> {
  const rows = await baseDb.select({ status: signingKeysTable.status }).from(signingKeysTable);
  const have = new Set(rows.map((row) => row.status));
  if (!have.has('current')) await mintKey(baseDb, 'current');
  if (!have.has('next')) await mintKey(baseDb, 'next');
}

async function rotationDue(db: DbOrTx): Promise<boolean> {
  const [next] = await db
    .select({ id: signingKeysTable.id })
    .from(signingKeysTable)
    .where(and(eq(signingKeysTable.status, 'next'), lt(signingKeysTable.createdAt, isoDateAgo(rotationPeriod))));
  return next !== undefined;
}

/**
 * Rotates the keys once `next` is older than the rotation period; concurrent calls rotate once.
 * @returns Whether this call rotated.
 */
export async function rotateSigningKeys(): Promise<boolean> {
  if (!(await rotationDue(baseDb))) return false;
  const rotated = await baseDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('signing_key_rotation', 0))`);
    if (!(await rotationDue(tx))) return false;
    await tx.delete(signingKeysTable).where(eq(signingKeysTable.status, 'previous'));
    await tx.update(signingKeysTable).set({ status: 'previous' }).where(eq(signingKeysTable.status, 'current'));
    await tx.update(signingKeysTable).set({ status: 'current' }).where(eq(signingKeysTable.status, 'next'));
    await mintKey(tx, 'next');
    return true;
  });
  if (rotated) verifyCache = null;
  return rotated;
}

/** Private JWKs, `current` first since it signs; `next` and `previous` are only published. */
export async function readSigningJwks(): Promise<{ keys: JWK[] }> {
  const rows = await baseDb.select().from(signingKeysTable);
  const order: Record<SigningKeyModel['status'], number> = { current: 0, next: 1, previous: 2 };
  const keys = rows
    .sort((a, b) => order[a.status] - order[b.status])
    .map((row): JWK => storedJwkSchema.parse(JSON.parse(decryptData(row.privateJwk, encryptionPurpose))));
  return { keys };
}

/**
 * The first key `readSigningJwks` lists, imported for RS256, with its `kid`: `current` while one exists.
 * @throws Error when the keystore is empty; the OAuth service mints keys at boot.
 */
export async function currentSigningKey() {
  const [current] = (await readSigningJwks()).keys;
  if (!current?.kid) throw new Error('currentSigningKey: the keystore holds no current signing key');
  return { kid: current.kid, key: await importJWK(current, alg) };
}

/** The `kid` of the key that signs, undefined while the keystore holds none. */
export async function currentSigningKeyId(): Promise<string | undefined> {
  const [key] = await baseDb.select({ id: signingKeysTable.id }).from(signingKeysTable).where(eq(signingKeysTable.status, 'current')).limit(1);
  return key?.id;
}

function publicHalf({ kid, alg, use, ...key }: JWK): JWK {
  return { ...createPublicKey(createPrivateKey({ key, format: 'jwk' })).export({ format: 'jwk' }), kid, alg, use };
}

async function readPublicJwkSet(): Promise<ReturnType<typeof createLocalJWKSet>> {
  const { keys } = await readSigningJwks();
  // A copied row repeats a key, and two keys under one `kid` would verify nothing.
  const keySet = createLocalJWKSet({ keys: [...new Map(keys.map((key) => [key.kid, publicHalf(key)])).values()] });
  verifyCache = { at: Date.now(), keySet };
  return keySet;
}

/** Public keys for in-process verification; a key minted since the cached read still verifies at once. */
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

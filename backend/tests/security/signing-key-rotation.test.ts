// review:unreviewed

import { eq } from 'drizzle-orm';
import { calculateJwkThumbprint, exportJWK, generateKeyPair, importJWK, SignJWT } from 'jose';
import { nanoid } from 'nanoid';
import { listAttachments } from 'sdk';
import { appConfig } from 'shared';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { baseDb } from '#/db/db';
import { mintMissingSigningKeys, readSigningJwks, rotateSigningKeys } from '#/modules/oauth-server/keystore';
import { resourceUri } from '#/modules/oauth-server/resources';
import { signingKeysTable } from '#/modules/oauth-server/signing-keys-db';
import { isoDateAgo } from '#/utils/iso-date';
import { TimeSpan } from '#/utils/time-span';
import { adminRole } from '../fixtures';
import { createTestOrganization } from '../helpers';
import { bearerHeaders, serviceAccountWithKey } from '../oauth-helpers';
import { createAppClient } from '../test-client';
import { clearSecurityTestData, createFactorOrgUser } from './helpers';

/** A private signing key that leaked, under the `kid` its row in `signing_keys` publishes. */
interface SigningKey {
  kid: string;
  privateKey: CryptoKey | Uint8Array;
}

/** A key minted like the keystore's keys but with no row: a key taken out of the keystore. */
async function removedKey(): Promise<SigningKey> {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const kid = await calculateJwkThumbprint({ ...(await exportJWK(publicKey)), alg: 'RS256', use: 'sig' });
  return { kid, privateKey };
}

/** The verifier trusts only keys the keystore holds; a retired key stays as `previous` for one more rotation. */
describe('signing key rotation', async () => {
  const call = await createAppClient();
  let current: SigningKey;

  beforeAll(async () => {
    await mintMissingSigningKeys();
    const [currentJwk] = (await readSigningJwks()).keys;
    current = { kid: currentJwk.kid ?? '', privateKey: await importJWK(currentJwk, 'RS256') };
  });

  afterEach(async () => await clearSecurityTestData());

  /** A well-formed access token for an active API key, signed with `key` as the holder of a leaked key would. */
  async function forgedAccessToken(key: SigningKey) {
    const org = await createTestOrganization();
    const admin = await createFactorOrgUser(call, org.tenantId, org.id, `admin-${nanoid(8)}`, adminRole);
    const { clientId: accountId, keyId } = await serviceAccountWithKey(org, admin.sessionCookie);
    const jwt = await new SignJWT({
      tenant_id: org.tenantId,
      client_id: accountId,
      actor_kind: 'service_account',
      key_id: keyId,
      scope: 'attachment:read',
    })
      .setProtectedHeader({ alg: 'RS256', kid: key.kid, typ: 'at+jwt' })
      .setSubject(accountId)
      .setIssuer(appConfig.oauthUrl)
      .setAudience(resourceUri({ type: 'api', tenantId: org.tenantId }))
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(key.privateKey);
    const read = await call(listAttachments, { path: { tenantId: org.tenantId, organizationId: org.id }, headers: bearerHeaders(jwt) });
    return { status: read.response.status, error: read.error };
  }

  it('must not act via an access token signed by a key the keystore no longer holds', async () => {
    expect(await forgedAccessToken(await removedKey())).toMatchObject({ status: 401, error: { reason: 'invalid_token' } });
  });

  // `runtime_role` can insert this row, but without the encryption key only a copied real ciphertext decrypts.
  it('must not act via an access token signed by a key planted in the keystore', async () => {
    const planted = await removedKey();
    const [real] = await baseDb.select().from(signingKeysTable).where(eq(signingKeysTable.status, 'current'));
    await baseDb.delete(signingKeysTable).where(eq(signingKeysTable.status, 'previous'));
    await baseDb.insert(signingKeysTable).values({ id: planted.kid, status: 'previous', privateJwk: real.privateJwk });
    try {
      expect(await forgedAccessToken(planted)).toMatchObject({ status: 401, error: { reason: 'invalid_token' } });
    } finally {
      await baseDb.delete(signingKeysTable).where(eq(signingKeysTable.id, planted.kid));
    }
  });

  it('still verifies an access token signed by the current key (positive control)', async () => {
    expect(await forgedAccessToken(current)).toMatchObject({ status: 200 });
  });

  async function ageNextKey() {
    await baseDb
      .update(signingKeysTable)
      .set({ createdAt: isoDateAgo(new TimeSpan(365, 'd')) })
      .where(eq(signingKeysTable.status, 'next'));
  }

  it('still verifies an access token signed by the retired key after one rotation, not after a second', async () => {
    await ageNextKey();
    expect(await rotateSigningKeys()).toBe(true);
    expect(await forgedAccessToken(current)).toMatchObject({ status: 200 });

    await ageNextKey();
    expect(await rotateSigningKeys()).toBe(true);
    expect(await forgedAccessToken(current)).toMatchObject({ status: 401, error: { reason: 'invalid_token' } });
  });
});

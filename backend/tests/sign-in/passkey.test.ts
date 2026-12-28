// review:unreviewed

import { eq } from 'drizzle-orm';
import { createPasskey, deletePasskey, generatePasskeyChallenge, getMyAuth } from 'sdk';
import { nanoid } from 'shared/utils/nanoid';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { passkeySchema } from '#/modules/auth/flows/passkeys/passkeys-schema';
import { usersTable } from '#/modules/user/user-db';
import { defaultHeaders, signUpUser } from '../fixtures';
import { authCookie, createMfaToken, createTestSession, createTestUser, emailsTo, expectRejection, insertPasskey } from '../helpers';
import { passkeyChallenge, passkeySignIn } from '../security/helpers';
import { softwarePasskey } from '../software-passkey';
import { createAppClient, dataOf } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

afterEach(async () => {
  await clearDatabase();
});

describe('Passkey Authentication', async () => {
  const call = await createAppClient();

  async function userWithPasskey(email = signUpUser.email) {
    const user = await createTestUser(email);
    return { user, passkey: await insertPasskey(user) };
  }

  describe('Challenge Generation', () => {
    it('should generate a sign-in challenge that lists no credentials', async () => {
      await userWithPasskey();

      const { challenge: value, credentialIds } = await passkeyChallenge('authentication');
      expect(value).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(credentialIds).toHaveLength(0);
    });

    it("should list the account's passkeys for an MFA challenge", async () => {
      const { user } = await userWithPasskey();
      const second = await insertPasskey(user);
      const mfaCookie = authCookie('mfa-challenge', await createMfaToken(user));

      const { credentialIds } = await passkeyChallenge('mfa', mfaCookie);
      expect(credentialIds).toHaveLength(2);
      expect(credentialIds).toContain(second.credentialId);
    });

    it('should reject an MFA challenge without a second-factor challenge in progress', async () => {
      const user = await createTestUser(signUpUser.email);
      await db.update(usersTable).set({ mfaRequired: true }).where(eq(usersTable.id, user.id));

      const { response: res, error } = await call(generatePasskeyChallenge, { body: { purpose: 'mfa' }, headers: defaultHeaders });
      await expectRejection({ response: res, error }, 401, 'mfa-challenge_not_found');
    });
  });

  describe('Passkey Verification', () => {
    it('should reject verification without a challenge', async () => {
      const { passkey } = await userWithPasskey();

      await expectRejection(await passkeySignIn(passkey.assert(nanoid(43)), ''), 401, 'passkey_verification_failed');
    });

    it.each([
      ['an unknown credential ID', nanoid(32)],
      ['an empty credential ID', ''],
      ['a very long credential ID', 'a'.repeat(1000)],
    ])('should reject verification with %s', async (_label, credentialId) => {
      const { challenge: value, cookie } = await passkeyChallenge('authentication');

      const unknown = await passkeySignIn(softwarePasskey({ credentialId }).assert(value), cookie);
      await expectRejection(unknown, 404, 'passkey_not_found');
    });

    // Client data past its string cap is rejected by the body schema, before verification runs.
    it.each([
      ['invalid JSON', 'invalid-json', 401, 'passkey_verification_failed'],
      ['very long client data', 'a'.repeat(10000), 400, 'form.too_big'],
    ])('should reject verification with %s', async (_label, clientDataJSON, status, type) => {
      const { passkey } = await userWithPasskey();
      const { challenge: value, cookie } = await passkeyChallenge('authentication');
      const assertion = passkey.assert(value);
      assertion.response.clientDataJSON = clientDataJSON;

      await expectRejection(await passkeySignIn(assertion, cookie), status, type);
    });
  });

  describe('Passkey Responses', () => {
    // The schema leaves out the credential id, public key and signature counter; nothing strips a body at runtime.
    it('should return a new passkey and the account page with the passkey schema fields only', async () => {
      const user = await createTestUser(signUpUser.email);
      const sessionCookie = await createTestSession(user);
      const { challenge: value, cookie: challengeCookie } = await passkeyChallenge('registration', sessionCookie);

      const created = await call(createPasskey, {
        body: { attestation: softwarePasskey().attest(value), nameOnDevice: 'Test device' },
        headers: { ...defaultHeaders, Cookie: `${sessionCookie}; ${challengeCookie}` },
      });
      expect(created.response.status).toBe(201);
      const listed = await call(getMyAuth, { headers: { ...defaultHeaders, Cookie: sessionCookie } });

      const fields = Object.keys(passkeySchema.shape).sort();
      expect(Object.keys(dataOf(created)).sort()).toEqual(fields);
      expect(dataOf(listed).passkeys.map((passkey) => Object.keys(passkey).sort())).toEqual([fields]);
    });
  });

  describe('Passkey Deletion Notice', () => {
    it('should email a passkey deletion once, for the delete that removed it', async () => {
      const { user, passkey } = await userWithPasskey();
      const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };
      const deletionEmails = () => emailsTo(user.email).filter(({ statics }) => statics.type === 'passkey-deleted');

      expect((await call(deletePasskey, { path: { passkeyId: passkey.id }, headers })).response.status).toBe(204);
      expect((await call(deletePasskey, { path: { passkeyId: passkey.id }, headers })).response.status).toBe(204);
      expect(deletionEmails()).toHaveLength(1);
    });
  });

  describe('Passkey Deletion (IDOR)', () => {
    // GHSA-4vcf-q4xf-f48m: a user cannot delete another user's passkey by its id.
    it("must not delete another user's passkey via its id", async () => {
      const victim = await createTestUser('victim@example.com');
      const attacker = await createTestUser('attacker@example.com');

      const victimPasskey = await insertPasskey(victim);
      const stored = () => db.select().from(passkeysTable).where(eq(passkeysTable.id, victimPasskey.id));
      const remove = async (cookie: string) =>
        (await call(deletePasskey, { path: { passkeyId: victimPasskey.id }, headers: { ...defaultHeaders, Cookie: cookie } })).response.status;

      // The delete matches only the caller's own passkeys: a no-op for the attacker.
      expect(await remove(await createTestSession(attacker))).toBe(204);
      expect(await stored()).toHaveLength(1);

      // Positive control: the owner's delete removes it.
      expect(await remove(await createTestSession(victim))).toBe(204);
      expect(await stored()).toHaveLength(0);
    });
  });
});

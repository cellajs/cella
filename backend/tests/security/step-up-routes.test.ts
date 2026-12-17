// review:unreviewed

import { eq } from 'drizzle-orm';
import {
  createApiKey,
  createPasskey,
  createServiceAccount,
  createTotp,
  deleteMe,
  deletePasskey,
  deleteTotp,
  generateTotpKey,
  revokeMySessions,
  startSsoAddIdentity,
  stepUp,
  toggleMfa,
  updateMembership,
  updateServiceAccount,
} from 'sdk';
import type { OrganizationRole } from 'shared';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import type { AuthMethod } from '#/modules/auth/core/auth-methods';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { totpsTable } from '#/modules/auth/flows/totps/totps-db';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { usersTable } from '#/modules/user/user-db';
import { encodeBase32 } from '#/utils/base32';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import {
  authCookie,
  createTestOrganization,
  createTestUser,
  createTotpUser,
  expectRefusal,
  insertPasskey,
  insertTestSession,
  membersOf,
  sessionRow,
  totpCode,
} from '../helpers';
import { inviteToOrganization } from '../invitations/helpers';
import { softwarePasskey } from '../software-passkey';
import { createAppClient, dataOf, type TestResult } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, orgMembershipOf, passkeyChallenge, passkeysOf } from './helpers';
import {
  asSession,
  insertSession,
  insertStaleSession,
  insertSteppedUpSession,
  keepCookiesOf,
  stepUpByEmail,
  type TestSession,
} from './session-helpers';

setTestConfig({ enabledAuthMethods: ['passkey', 'totp', 'magic', 'sso'] });

afterEach(async () => await clearSecurityTestData());

const expectStepUpRequired = (result: TestResult) => expectRefusal(result, 403, 'step_up_required');

/** An account-security route needs a recent proof that the user is present on the very session that calls it. */
describe('account-security routes need a step-up', async () => {
  const call = await createAppClient();

  /** A TOTP holder with MFA off, so a factor can go without turning MFA off with it. */
  const totpHolder = async (label: string) => {
    const user = await createTotpUser(`${label}@security-test.com`);
    await db.update(usersTable).set({ mfaRequired: false }).where(eq(usersTable.id, user.id));
    return user;
  };

  const stepUpWithTotp = async (session: TestSession) => {
    const { response } = await call(stepUp, { body: { totpCode: totpCode() }, headers: session.headers });
    expect(response.status).toBe(204);
    keepCookiesOf(session, response);
  };

  it('must not add a passkey via a stale session', async () => {
    const user = await totpHolder('add-passkey');
    const session = await insertStaleSession(user);
    const authenticator = softwarePasskey();

    const register = async () => {
      const issued = await passkeyChallenge('registration');
      return call(createPasskey, {
        body: { attestation: authenticator.attest(issued.challenge), nameOnDevice: 'Laptop' },
        headers: { ...defaultHeaders, Cookie: `${session.cookie}; ${issued.cookie}` },
      });
    };

    await expectStepUpRequired(await register());
    expect(await passkeysOf(user.id)).toHaveLength(0);

    await stepUpWithTotp(session);
    expect((await register()).response.status).toBe(201);
    expect(await passkeysOf(user.id)).toHaveLength(1);
  });

  it('must not delete a passkey via a stale session', async () => {
    const user = await totpHolder('delete-passkey');
    const passkey = await insertPasskey(user);
    const session = await insertStaleSession(user);

    await expectStepUpRequired(await call(deletePasskey, { path: { passkeyId: passkey.id }, headers: session.headers }));
    expect(await passkeysOf(user.id)).toHaveLength(1);

    await stepUpWithTotp(session);
    expect((await call(deletePasskey, { path: { passkeyId: passkey.id }, headers: session.headers })).response.status).toBe(204);
    expect(await passkeysOf(user.id)).toHaveLength(0);
  });

  it('must not set up an authenticator app via a stale session', async () => {
    const user = await createTestUser('setup-totp@security-test.com');
    const session = await insertStaleSession(user);
    const secret = encodeBase32(crypto.getRandomValues(new Uint8Array(20)));
    const withChallenge = () => ({ ...defaultHeaders, Cookie: `${session.cookie}; ${authCookie('totp-challenge', secret)}` });
    const totpsOf = () => db.select().from(totpsTable).where(eq(totpsTable.userId, user.id));

    await expectStepUpRequired(await call(generateTotpKey, { headers: session.headers }));
    await expectStepUpRequired(await call(createTotp, { body: { code: totpCode(secret) }, headers: withChallenge() }));
    expect(await totpsOf()).toHaveLength(0);

    await stepUpByEmail(session);
    expect((await call(generateTotpKey, { headers: session.headers })).response.status).toBe(200);
    expect((await call(createTotp, { body: { code: totpCode(secret) }, headers: withChallenge() })).response.status).toBe(201);
    expect(await totpsOf()).toHaveLength(1);
  });

  it('must not pass beyond setting up a factor via the emailed code of a user who lost theirs', async () => {
    const user = await totpHolder('lost-factor');
    const passkey = await insertPasskey(user);
    const session = await insertStaleSession(user);
    const authenticator = softwarePasskey();

    await stepUpByEmail(session);
    // The emailed code only sets up a new factor; the new factor, proven here, opens everything else.
    await expectStepUpRequired(await call(deletePasskey, { path: { passkeyId: passkey.id }, headers: session.headers }));
    const issued = await passkeyChallenge('registration');
    const created = await call(createPasskey, {
      body: { attestation: authenticator.attest(issued.challenge), nameOnDevice: 'New phone' },
      headers: { ...defaultHeaders, Cookie: `${session.cookie}; ${issued.cookie}` },
    });
    expect(created.response.status).toBe(201);
    keepCookiesOf(session, created.response);
    expect((await call(deletePasskey, { path: { passkeyId: passkey.id }, headers: session.headers })).response.status).toBe(204);
  });

  it('steps the session up with the authenticator it sets up, so a factor-kind route passes next', async () => {
    const user = await createTestUser('setup-totp-stamp@security-test.com');
    const session = await insertStaleSession(user);
    const secret = encodeBase32(crypto.getRandomValues(new Uint8Array(20)));

    await stepUpByEmail(session);
    const withChallenge = { ...defaultHeaders, Cookie: `${session.cookie}; ${authCookie('totp-challenge', secret)}` };
    expect((await call(createTotp, { body: { code: totpCode(secret) }, headers: withChallenge })).response.status).toBe(201);
    expect(await sessionRow(session.id)).toMatchObject({ steppedUpVia: 'totp' });
  });

  it('must not delete the authenticator app via a stale session', async () => {
    const user = await totpHolder('delete-totp');
    const session = await insertStaleSession(user);
    const totpsOf = () => db.select().from(totpsTable).where(eq(totpsTable.userId, user.id));

    await expectStepUpRequired(await call(deleteTotp, { headers: session.headers }));
    expect(await totpsOf()).toHaveLength(1);

    await stepUpWithTotp(session);
    expect((await call(deleteTotp, { headers: session.headers })).response.status).toBe(204);
    expect(await totpsOf()).toHaveLength(0);
  });

  it('must not turn MFA on via a stale session', async () => {
    const user = await totpHolder('mfa-on');
    await insertPasskey(user);
    const session = await insertStaleSession(user);
    const mfaOf = async () => (await db.select().from(usersTable).where(eq(usersTable.id, user.id)))[0].mfaRequired;

    await expectStepUpRequired(await call(toggleMfa, { body: { mfaRequired: true }, headers: session.headers }));
    expect(await mfaOf()).toBe(false);

    await stepUpWithTotp(session);
    expect((await call(toggleMfa, { body: { mfaRequired: true }, headers: session.headers })).response.status).toBe(200);
    expect(await mfaOf()).toBe(true);
  });

  it('must not add an institution identity via a session stolen right after its sign-in', async () => {
    const user = await createTestUser('add-identity@security-test.com');
    const session = await insertSession(user);
    const pins = () => db.select().from(tokensTable).where(eq(tokensTable.kind, 'sso-add-identity'));

    await expectStepUpRequired(await call(startSsoAddIdentity, { headers: session.headers }));
    expect(await pins()).toHaveLength(0);

    await stepUpByEmail(session);
    expect((await call(startSsoAddIdentity, { headers: session.headers })).response.status).toBe(204);
    expect(await pins()).toHaveLength(1);
  });

  it('must not hand out a role that administers via a stolen session, neither by an invite nor by raising a member', async () => {
    const org = await createTestOrganization();
    const admin = await createOrgUser(call, org.tenantId, org.id, 'stolen-admin', adminRole);
    const member = await createOrgUser(call, org.tenantId, org.id, 'accomplice', memberRole);
    const session = await insertSession(admin);
    const membershipId = (await orgMembershipOf(member.id, org.id)).id;

    const invite = (role: OrganizationRole) => inviteToOrganization(org, [`thief-${role}@security-test.com`], role, session.cookie);
    const raise = () =>
      call(updateMembership, {
        path: { tenantId: org.tenantId, organizationId: org.id, membershipId },
        body: { role: adminRole },
        headers: session.headers,
      });

    await expectStepUpRequired(await invite(adminRole));
    await expectStepUpRequired(await raise());
    expect((await orgMembershipOf(member.id, org.id)).role).toBe(memberRole);

    // Positive controls: a role that administers nothing asks for no step-up, and the emailed code opens both acts.
    expect((await invite(memberRole)).response.status).toBe(200);
    await stepUpByEmail(session);
    expect((await invite(adminRole)).response.status).toBe(200);
    expect((await raise()).response.status).toBe(200);
  });

  it('must not delete the account via a stale session', async () => {
    const user = await createTestUser('delete-account@security-test.com');
    const session = await insertStaleSession(user);
    const accounts = () => db.select().from(usersTable).where(eq(usersTable.id, user.id));

    await expectStepUpRequired(await call(deleteMe, { headers: session.headers }));
    expect(await accounts()).toHaveLength(1);

    await stepUpByEmail(session);
    expect((await call(deleteMe, { headers: session.headers })).response.status).toBe(204);
    expect(await accounts()).toHaveLength(0);
  });

  it('must not let a session end another session of its user without step-up', async () => {
    const user = await createTestUser('copied-cookie@security-test.com');
    // A cookie copied an hour ago, and the owner's new sign-in on another device.
    const [copied, signedIn] = [await insertStaleSession(user), await insertSession(user)];
    const revoke = (session: TestSession, ids: string[]) => call(revokeMySessions, { body: { ids }, headers: session.headers });

    await expectStepUpRequired(await revoke(copied, [signedIn.id]));
    expect((await sessionRow(signedIn.id)).revokedAt).toBeNull();

    // The owner's recent sign-in passes and ends the copy; a session ends itself without a step-up.
    expect((await revoke(signedIn, [copied.id])).response.status).toBe(200);
    expect(await sessionRow(copied.id)).toMatchObject({ revocationReason: 'other_session' });
    const signingOut = await insertStaleSession(user);
    expect((await revoke(signingOut, [signingOut.id])).response.status).toBe(200);
    expect(await sessionRow(signingOut.id)).toMatchObject({ revocationReason: 'sign_out' });
  });

  /** An organization whose admin has no second factor. */
  const keyMinting = async (label: string) => {
    const org = await createTestOrganization();
    const admin = await createOrgUser(call, org.tenantId, org.id, label, adminRole);
    const path = { tenantId: org.tenantId, organizationId: org.id };
    return {
      admin,
      path,
      createAccount: (session: TestSession) =>
        call(createServiceAccount, {
          path,
          body: { name: 'CI bot', role: memberRole, apiKey: { name: 'deploy', scopes: 'all' } },
          headers: session.headers,
        }),
      createKey: (session: TestSession, id: string) =>
        call(createApiKey, { path: { ...path, serviceAccountId: id }, body: { name: 'second', scopes: 'all' }, headers: session.headers }),
      accounts: () => db.select().from(serviceAccountsTable).where(eq(serviceAccountsTable.tenantId, org.tenantId)),
      keys: () => db.select().from(apiKeysTable).where(eq(apiKeysTable.tenantId, org.tenantId)),
    };
  };

  it('must not mint an API key without a second factor proven on the session', async () => {
    const minting = await keyMinting('key-minter');
    const session = await insertSession(minting.admin);

    // A fresh sign-in and an emailed code prove presence, not a factor: the user is asked to set a factor up.
    const fresh = await minting.createAccount(session);
    await expectStepUpRequired(fresh);
    expect(membersOf(fresh.error)).toEqual({ methods: ['enroll'] });
    await stepUpByEmail(session);
    await expectStepUpRequired(await minting.createAccount(session));
    expect(await minting.accounts()).toHaveLength(0);

    // Setting up a passkey counts as a factor proven on this session.
    const issued = await passkeyChallenge('registration');
    const registered = await call(createPasskey, {
      body: { attestation: softwarePasskey().attest(issued.challenge), nameOnDevice: 'Laptop' },
      headers: { ...defaultHeaders, Cookie: `${session.cookie}; ${issued.cookie}` },
    });
    expect(registered.response.status).toBe(201);
    keepCookiesOf(session, registered.response);
    const created = await minting.createAccount(session);
    expect(created.response.status).toBe(201);
    const accountId = dataOf(created).serviceAccount.id;

    // A further key for the account needs the step-up as well.
    await expectStepUpRequired(await minting.createKey(await insertStaleSession(minting.admin), accountId));
    expect(await minting.keys()).toHaveLength(1);
    expect((await minting.createKey(session, accountId)).response.status).toBe(201);
    expect(await minting.keys()).toHaveLength(2);
  });

  it('must not mint an API key via an SSO sign-in whose institution asserted no MFA', async () => {
    const minting = await keyMinting('sso-key-minter');
    const signedIn = async (steppedUpVia?: 'sso') => {
      const { id, cookie } = await insertTestSession(minting.admin, { authMethod: 'surfconext', ageMs: 60 * 1000, steppedUpVia });
      return asSession(id, cookie);
    };

    await expectStepUpRequired(await minting.createAccount(await signedIn()));
    expect(await minting.accounts()).toHaveLength(0);
    // Positive control: the institution asserted MFA at the sign-in a minute ago.
    expect((await minting.createAccount(await signedIn('sso'))).response.status).toBe(201);
  });

  it('must not re-enable a disabled service account without a second factor proven on the session', async () => {
    const minting = await keyMinting('re-enabler');
    await insertPasskey(minting.admin);
    const factor = await insertSteppedUpSession(minting.admin, 'passkey');
    const created = await minting.createAccount(factor);
    const accountId = dataOf(created).serviceAccount.id;
    const setStatus = (session: TestSession, status: 'active' | 'disabled') =>
      call(updateServiceAccount, { path: { ...minting.path, serviceAccountId: accountId }, body: { status }, headers: session.headers });

    // Disabling takes access away and needs no step-up; re-enabling gives the keys their access back.
    const stale = await insertStaleSession(minting.admin);
    expect((await setStatus(stale, 'disabled')).response.status).toBe(200);
    await expectStepUpRequired(await setStatus(stale, 'active'));
    expect((await minting.accounts())[0]?.status).toBe('disabled');
    expect((await setStatus(factor, 'active')).response.status).toBe(200);
  });

  it("must not pass the guard via a step-up of the user's other session", async () => {
    const user = await totpHolder('two-browsers');
    const [stepped, other] = [await insertStaleSession(user), await insertStaleSession(user)];
    await stepUpWithTotp(stepped);

    await expectStepUpRequired(await call(deleteTotp, { headers: other.headers }));
    expect((await call(deleteTotp, { headers: stepped.headers })).response.status).toBe(204);
  });

  it('must not pass the guard via a step-up older than ten minutes', async () => {
    const user = await totpHolder('old-step-up');
    const session = await insertStaleSession(user);
    await stepUpWithTotp(session);
    await db
      .update(sessionsTable)
      .set({ steppedUpAt: new Date(Date.now() - 11 * 60 * 1000).toISOString() })
      .where(eq(sessionsTable.id, session.id));

    await expectStepUpRequired(await call(deleteTotp, { headers: session.headers }));
    expect(await db.select().from(totpsTable).where(eq(totpsTable.userId, user.id))).toHaveLength(1);
  });

  it('must not pass the guard via a recent sign-in that proved no factor the user holds', async () => {
    const user = await totpHolder('recent-magic-sign-in');
    const totpsOf = () => db.select().from(totpsTable).where(eq(totpsTable.userId, user.id));
    const signedIn = async (authMethod: AuthMethod) => {
      const { id, cookie } = await insertTestSession(user, { authMethod, ageMs: 60 * 1000 });
      return asSession(id, cookie);
    };

    // A magic link proves the inbox, not the authenticator app the account holds.
    await expectStepUpRequired(await call(deleteTotp, { headers: (await signedIn('magic')).headers }));
    expect(await totpsOf()).toHaveLength(1);

    // Positive control: an mfa session carries its second factor as its step-up, never as its sign-in method.
    const mfa = await insertTestSession(user, { authMethod: 'magic', kind: 'mfa', steppedUpVia: 'totp', ageMs: 60 * 1000 });
    expect((await call(deleteTotp, { headers: asSession(mfa.id, mfa.cookie).headers })).response.status).toBe(204);
    expect(await totpsOf()).toHaveLength(0);
  });
});

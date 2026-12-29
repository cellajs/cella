// review:unreviewed

import { eq } from 'drizzle-orm';
import {
  batchDeleteUsers,
  createPasskey,
  createTotp,
  deletePasskey,
  generateTotpKey,
  getMe,
  joinOrganization,
  listAttachments,
  listTenants,
  sendStepUpCode,
  toggleMfa,
  updateOrganization,
} from 'sdk';
import { generateId } from 'shared/utils/entity-id';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { totpsTable } from '#/modules/auth/flows/totps/totps-db';
import { usersTable } from '#/modules/user/user-db';
import { encodeBase32 } from '#/utils/base32';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import {
  authCookie,
  createSystemAdminUser,
  createTestOrganization,
  createTestSession,
  createTestUser,
  enableMFAForUser,
  expectRejection,
  getUserByEmail,
  insertOrgMembership,
  insertTestSession,
  type TestSessionOpts,
  totpCode,
} from '../helpers';
import { softwarePasskey } from '../software-passkey';
import { createAppClient, dataOf } from '../test-client';
import { clearDatabase } from '../test-utils';
import { orgMembershipOf, passkeyChallenge, passkeysOf } from './helpers';
import { asSession, keepCookiesOf, stampSteppedUp, stepUpByEmail, type TestSession } from './session-helpers';

afterEach(async () => await clearDatabase());

/** Past the ten-minute step-up window: the passkey sign-in no longer proves the session. */
const staleMs = 11 * 60 * 1000;

describe('System admin writes', async () => {
  const call = await createAppClient();

  it('must not delete users through a system admin session without a recent second factor', async () => {
    const admin = await createSystemAdminUser('lifted-cookie-admin@security-test.com');
    const target = await createTestUser('target@security-test.com');
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin, { ageMs: staleMs }) };

    await expectRejection(await call(batchDeleteUsers, { body: { ids: [target.id] }, headers }), 403, 'step_up_required');
    expect(await getUserByEmail(target.email)).toHaveLength(1);
  });

  it("must not delete another system admin, the caller or an organization's last admin, with a recent second factor", async () => {
    const admin = await createSystemAdminUser('warm-admin@security-test.com');
    const otherAdmin = await createSystemAdminUser('other-admin@security-test.com');
    const user = await createTestUser('plain-user@security-test.com');
    const organization = await createTestOrganization();
    const lastAdmin = await createTestUser('last-admin@security-test.com');
    await insertOrgMembership(lastAdmin.id, organization, { role: adminRole, displayOrder: 1 });
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };

    const ids = [otherAdmin.id, admin.id, lastAdmin.id, user.id];
    const deleted = await call(batchDeleteUsers, { body: { ids }, headers });

    expect(deleted.response.status).toBe(200);
    const { rejectedIds } = dataOf(deleted);
    expect(new Set(rejectedIds)).toEqual(new Set([otherAdmin.id, admin.id, lastAdmin.id]));
    expect(await getUserByEmail(otherAdmin.email)).toHaveLength(1);
    expect(await getUserByEmail(admin.email)).toHaveLength(1);
    expect(await getUserByEmail(lastAdmin.email)).toHaveLength(1);
    expect(await getUserByEmail(user.email)).toHaveLength(0);
  });

  it('must not read or write inside a tenant through the system role alone, with a recent second factor too', async () => {
    const organization = await createTestOrganization();
    const admin = await createSystemAdminUser('tenant-write-admin@security-test.com');
    const path = { organizationId: organization.id };
    const cookie = await createTestSession(admin);
    const headers = { ...defaultHeaders, Cookie: cookie };
    const update = () => call(updateOrganization, { path, body: { name: 'Support fix' }, headers });
    const list = () => call(listAttachments, { path, headers });

    // `tenantGuard` decides before `orgGuard`: the tenant rejects an admin who holds no membership in it.
    await expectRejection(await update(), 403, 'forbidden');
    await expectRejection(await list(), 403, 'forbidden');

    // Positive control: once the admin joins, the same requests pass as a member's.
    const joined = await call(joinOrganization, { body: { organizationId: organization.id }, headers });
    expect(joined.response.status).toBe(200);
    expect((await update()).response.status).toBe(200);
    expect((await list()).response.status).toBe(200);
  });

  it('must not act as system admin for an account without a second factor, and asks it to enroll one', async () => {
    const admin = await createSystemAdminUser('no-factor-admin@security-test.com');
    await db.delete(passkeysTable).where(eq(passkeysTable.userId, admin.id));
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin, { authMethod: 'magic' }) };

    // The client still shows the system panel, whose step-up dialog sets up the factor.
    expect((await call(getMe, { headers })).data).toMatchObject({ isSystemAdmin: true });
    const read = await call(listTenants, { headers });
    await expectRejection(read, 403, 'step_up_required');
    expect(read.error).toMatchObject({ methods: ['enroll'] });
  });

  it('must not read a system route through a session that never proved the factor its admin holds', async () => {
    const admin = await createSystemAdminUser('mailbox-reads-admin@security-test.com');
    const read = async (opts: TestSessionOpts) => call(listTenants, { headers: { ...defaultHeaders, Cookie: await createTestSession(admin, opts) } });

    // The mailbox, an institution's login with or without its own MFA, and an emailed code.
    for (const opts of [
      { authMethod: 'magic' },
      { authMethod: 'surfconext' },
      { authMethod: 'surfconext', steppedUpVia: 'sso' },
      { authMethod: 'magic', steppedUpVia: 'email' },
    ] satisfies TestSessionOpts[]) {
      const rejected = await read(opts);
      await expectRejection(rejected, 403, 'step_up_required', JSON.stringify(opts));
      expect(rejected.error).toMatchObject({ methods: ['passkey'] });
    }

    // Positive control: a factor proven once, by the sign-in or a step-up, opens reads for the rest of the session.
    expect((await read({ authMethod: 'passkey', ageMs: staleMs })).response.status).toBe(200);
    expect((await read({ authMethod: 'magic', steppedUpVia: 'passkey', ageMs: staleMs })).response.status).toBe(200);
  });
});

/** A system admin works in an organization only as its member, through a join that is a system write. */
describe('System admin joins', async () => {
  const call = await createAppClient();

  const join = async (organizationId: string, cookie: string) =>
    call(joinOrganization, { body: { organizationId }, headers: { ...defaultHeaders, Cookie: cookie } });

  it('must not join an organization without the system role or a recent second factor', async () => {
    const organization = await createTestOrganization();
    const user = await createTestUser('join-plain-user@security-test.com');
    const admin = await createSystemAdminUser('join-stale-admin@security-test.com');

    await expectRejection(await join(organization.id, await createTestSession(user)), 403, 'no_sysadmin');
    await expectRejection(await join(organization.id, await createTestSession(admin, { ageMs: staleMs })), 403, 'step_up_required');
    expect(await orgMembershipOf(user.id, organization.id)).toBeUndefined();
    expect(await orgMembershipOf(admin.id, organization.id)).toBeUndefined();
  });

  it('joins at the most privileged role once, and raises a lower role the admin holds', async () => {
    const admin = await createSystemAdminUser('join-admin@security-test.com');
    const cookie = await createTestSession(admin);
    const organization = await createTestOrganization();

    const first = await join(organization.id, cookie);
    const membership = await orgMembershipOf(admin.id, organization.id);
    expect(membership).toMatchObject({ role: adminRole, createdBy: admin.id });
    expect(first.data).toMatchObject({ id: membership.id, role: adminRole });
    expect((await join(organization.id, cookie)).data).toMatchObject({ id: membership.id, role: adminRole });

    const held = await createTestOrganization();
    await insertOrgMembership(admin.id, held, { role: memberRole, displayOrder: 1 });
    expect((await join(held.id, cookie)).data).toMatchObject({ role: adminRole });
    expect(await orgMembershipOf(admin.id, held.id)).toMatchObject({ role: adminRole, updatedBy: admin.id });

    await expectRejection(await join(generateId(), cookie), 404, 'not_found');
  });
});

/** A stolen system admin session sets up a factor only by email code, and only for an admin who holds none. */
describe('System admin factors', async () => {
  const call = await createAppClient();

  /** A thief's fresh session of `admin`, from a magic link or an SSO sign-in whose institution asserted MFA. */
  const liftedSession = async (admin: { id: string }, signIn: 'magic' | 'sso') => {
    const { id, cookie } = await insertTestSession(admin, { authMethod: 'magic', steppedUpVia: signIn === 'sso' ? 'sso' : undefined });
    return asSession(id, cookie);
  };

  /** Sets up an authenticator app on `session` with a secret the thief holds, as the setup dialog does. */
  const setUpTotp = async (session: TestSession) => {
    const secret = encodeBase32(crypto.getRandomValues(new Uint8Array(20)));
    const generated = await call(generateTotpKey, { headers: session.headers });
    const withChallenge = { ...defaultHeaders, Cookie: `${session.cookie}; ${authCookie('totp-challenge', secret)}` };
    return { generated, created: await call(createTotp, { body: { code: totpCode(secret) }, headers: withChallenge }) };
  };

  const registerPasskey = async (session: TestSession) => {
    const issued = await passkeyChallenge('registration', session.cookie);
    const attestation = softwarePasskey().attest(issued.challenge);
    return call(createPasskey, {
      body: { attestation, nameOnDevice: 'Thief' },
      headers: { ...defaultHeaders, Cookie: `${session.cookie}; ${issued.cookie}` },
    });
  };

  const totpsOf = (userId: string) => db.select().from(totpsTable).where(eq(totpsTable.userId, userId));

  const expectNoSystemWrite = async (session: TestSession) => {
    const target = await createTestUser(`target-${crypto.randomUUID()}@security-test.com`);
    await expectRejection(await call(batchDeleteUsers, { body: { ids: [target.id] }, headers: session.headers }), 403, 'step_up_required');
    expect(await getUserByEmail(target.email)).toHaveLength(1);
  };

  it('must not set up a first factor through a fresh session or an SSO sign-in of a system admin', async () => {
    const admin = await createSystemAdminUser('first-factor-admin@security-test.com');
    await db.delete(passkeysTable).where(eq(passkeysTable.userId, admin.id));

    for (const signIn of ['magic', 'sso'] as const) {
      const session = await liftedSession(admin, signIn);
      const { generated, created } = await setUpTotp(session);
      await expectRejection(generated, 403, 'step_up_required');
      await expectRejection(created, 403, 'step_up_required');
      await expectRejection(await registerPasskey(session), 403, 'step_up_required');
      expect(await totpsOf(admin.id)).toHaveLength(0);
      expect(await passkeysOf(admin.id)).toHaveLength(0);
      await expectNoSystemWrite(session);
    }

    // Positive control: the emailed code sets up a first factor, which then proves the session.
    const session = await liftedSession(admin, 'magic');
    await stepUpByEmail(session);
    const { created } = await setUpTotp(session);
    expect(created.response.status).toBe(201);
    keepCookiesOf(session, created.response);
    const target = await createTestUser('first-factor-target@security-test.com');
    expect((await call(batchDeleteUsers, { body: { ids: [target.id] }, headers: session.headers })).response.status).toBe(200);
  });

  it('must not let the mailbox of a system admin who holds a factor set up another or remove one', async () => {
    const admin = await createSystemAdminUser('mailbox-admin@security-test.com');
    const [passkey] = await passkeysOf(admin.id);
    const fresh = await liftedSession(admin, 'magic');

    await expectRejection(await call(sendStepUpCode, { headers: fresh.headers }), 400, 'invalid_request');
    // Even a session stepped up by an emailed code sets up and removes no factor.
    const session = await stampSteppedUp(admin, fresh, 'email');
    const { generated } = await setUpTotp(session);
    await expectRejection(generated, 403, 'step_up_required');
    await expectRejection(await registerPasskey(session), 403, 'step_up_required');
    await expectRejection(await call(deletePasskey, { path: { passkeyId: passkey.id }, headers: session.headers }), 403, 'step_up_required');
    expect(await passkeysOf(admin.id)).toHaveLength(1);
    await expectNoSystemWrite(session);
  });

  it('must not count an SSO sign-in as the factor of a system admin who holds one', async () => {
    const admin = await createSystemAdminUser('sso-admin@security-test.com');
    const [passkey] = await passkeysOf(admin.id);
    const session = await liftedSession(admin, 'sso');

    await expectRejection(await call(deletePasskey, { path: { passkeyId: passkey.id }, headers: session.headers }), 403, 'step_up_required');
    await expectRejection(await registerPasskey(session), 403, 'step_up_required');
    expect(await passkeysOf(admin.id)).toHaveLength(1);

    await enableMFAForUser(admin.id);
    await expectRejection(await call(toggleMfa, { body: { mfaRequired: false }, headers: session.headers }), 403, 'step_up_required');
    const [{ mfaRequired }] = await db.select({ mfaRequired: usersTable.mfaRequired }).from(usersTable).where(eq(usersTable.id, admin.id));
    expect(mfaRequired).toBe(true);
    await expectNoSystemWrite(session);
  });
});

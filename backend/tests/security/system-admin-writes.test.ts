import { eq } from 'drizzle-orm';
import { batchDeleteUsers, getMe, listTenants, updateOrganization } from 'sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { defaultHeaders } from '../fixtures';
import { createSystemAdminUser, createTestOrganization, createTestSession, createTestUser, expectRefusal, getUserByEmail } from '../helpers';
import { createAppClient } from '../test-client';
import { clearDatabase } from '../test-utils';

afterEach(async () => await clearDatabase());

/** Past the ten-minute step-up window: the passkey sign-in no longer proves the session. */
const staleMs = 11 * 60 * 1000;

describe('System admin writes', async () => {
  const call = await createAppClient();

  it('must not delete users through a system admin session without a recent second factor', async () => {
    const admin = await createSystemAdminUser('lifted-cookie-admin@security-test.com');
    const target = await createTestUser('target@security-test.com');
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin, { ageMs: staleMs }) };

    await expectRefusal(await call(batchDeleteUsers, { body: { ids: [target.id] }, headers }), 403, 'step_up_required');
    expect(await getUserByEmail(target.email)).toHaveLength(1);
  });

  it('must not delete another system admin, or the caller, with a recent second factor', async () => {
    const admin = await createSystemAdminUser('warm-admin@security-test.com');
    const otherAdmin = await createSystemAdminUser('other-admin@security-test.com');
    const user = await createTestUser('plain-user@security-test.com');
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };

    const { data, response } = await call(batchDeleteUsers, { body: { ids: [otherAdmin.id, admin.id, user.id] }, headers });

    expect(response.status).toBe(200);
    const { rejectedIds } = data as { rejectedIds: string[] };
    expect(new Set(rejectedIds)).toEqual(new Set([otherAdmin.id, admin.id]));
    expect(await getUserByEmail(otherAdmin.email)).toHaveLength(1);
    expect(await getUserByEmail(admin.email)).toHaveLength(1);
    // Positive control: the plain user in the same batch is deleted.
    expect(await getUserByEmail(user.email)).toHaveLength(0);
  });

  it('must not write inside a tenant through a system admin session without a recent second factor', async () => {
    const organization = await createTestOrganization();
    const admin = await createSystemAdminUser('tenant-write-admin@security-test.com');
    const path = { tenantId: organization.tenantId, organizationId: organization.id };
    const stale = { ...defaultHeaders, Cookie: await createTestSession(admin, { ageMs: staleMs }) };

    await expectRefusal(await call(updateOrganization, { path, body: { name: 'Taken over' }, headers: stale }), 403, 'step_up_required');
    // Positive control: a passkey sign-in within the window writes.
    const fresh = { ...defaultHeaders, Cookie: await createTestSession(admin) };
    expect((await call(updateOrganization, { path, body: { name: 'Support fix' }, headers: fresh })).response.status).toBe(200);
  });

  it('must not act as system admin for an account without a second factor, and asks it to enroll one', async () => {
    const admin = await createSystemAdminUser('no-factor-admin@security-test.com');
    await db.delete(passkeysTable).where(eq(passkeysTable.userId, admin.id));
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin, { authStrategy: 'magic' }) };

    expect((await call(getMe, { headers })).data).toMatchObject({ isSystemAdmin: false });
    const read = await call(listTenants, { headers });
    await expectRefusal(read, 403, 'step_up_required');
    expect(read.error).toMatchObject({ methods: ['enroll'] });
  });
});

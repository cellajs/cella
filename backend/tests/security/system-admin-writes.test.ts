import { batchDeleteUsers } from 'sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultHeaders } from '../fixtures';
import { createSystemAdminUser, createTestSession, createTestUser, expectRefusal, getUserByEmail } from '../helpers';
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
});

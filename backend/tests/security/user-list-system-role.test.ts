import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAdminDb } from '#/db/db';
import { mockPastIsoDate } from '#/mocks';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import {
  createSystemAdminUser,
  createTestOrganization,
  createTestSession,
  type ErrorResponse,
  expectRefusal,
  insertPasskey,
  rawJsonRequest,
} from '../helpers';
import { assumeMembersReadPeople } from '../members-read-people';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser } from './helpers';

setTestConfig({ enabledAuthStrategies: ['passkey'] });

assumeMembersReadPeople();

type UserRow = { id: string; role?: string | null };

/**
 * The user list reaches every user sharing an organization with the caller. Which of them holds a system role is a
 * system admin's to know: shown to anyone else, as a field, a filter or a sort, it lists the system admins.
 */
describe('System roles in the user list', async () => {
  const call = await createAppClient();
  let member: { id: string; sessionCookie: string };
  let sysAdmin: { id: string; sessionCookie: string };

  const listUsers = async (as: { sessionCookie: string }, query: Record<string, string> = {}) => {
    const { status, body } = await rawJsonRequest(`/users?${new URLSearchParams(query)}`, as.sessionCookie);
    return { status, body: body as { results: UserRow[] } & ErrorResponse };
  };

  beforeAll(async () => {
    // A system admin lists every user, so one left by an earlier file in this worker would join the lists below.
    await clearSecurityTestData();
    const organization = await createTestOrganization();
    member = await createOrgUser(call, organization.tenantId, organization.id, 'role-list-member');
    // A system admin who is also a member here, so the member's list includes them.
    sysAdmin = await createOrgUser(call, organization.tenantId, organization.id, 'role-list-sysadmin');
    await getAdminDb('test setup').insert(systemRolesTable).values({ userId: sysAdmin.id, role: 'admin', createdAt: mockPastIsoDate() });
    // The role counts only for an account with a second factor.
    await insertPasskey(sysAdmin);
  });

  afterAll(async () => await clearSecurityTestData());

  it('must not reveal system admins via the role field of getUsers', async () => {
    const { status, body } = await listUsers(member);
    expect(status).toBe(200);
    expect(body.results.map((user) => user.id)).toContain(sysAdmin.id);
    for (const user of body.results) expect(user).not.toHaveProperty('role');
  });

  it('must not list system admins via the role filter or sort of getUsers', async () => {
    const queries: Record<string, string>[] = [{ role: 'admin' }, { orderBy: 'role desc' }];
    for (const query of queries) {
      const { status, body } = await listUsers(member, query);
      await expectRefusal({ status, body }, 403, 'forbidden', JSON.stringify(query));
      expect(body).not.toHaveProperty('items');
    }
  });

  it('returns, filters and sorts by the system role for a system admin (positive control)', async () => {
    const all = await listUsers(sysAdmin);
    expect(all.status).toBe(200);
    const roleOf = (id: string) => all.body.results.find((user) => user.id === id)?.role;
    expect(roleOf(sysAdmin.id)).toBe('admin');
    expect(roleOf(member.id)).toBeNull();

    const admins = await listUsers(sysAdmin, { role: 'admin' });
    expect(admins.status).toBe(200);
    expect(admins.body.results.map((user) => user.id)).toEqual([sysAdmin.id]);

    const sorted = await listUsers(sysAdmin, { orderBy: 'role asc' });
    expect(sorted.status).toBe(200);
    expect(sorted.body.results[0]?.id).toBe(sysAdmin.id);
  });

  it('lists every user for a system admin who belongs to no organization', async () => {
    const admin = await createSystemAdminUser('role-list-sysadmin-no-org@security-test.com');
    const { status, body } = await listUsers({ sessionCookie: await createTestSession(admin) });
    expect(status).toBe(200);
    expect(body.results.map((user) => user.id)).toContain(member.id);
  });
});

// review:unreviewed

import { type ListUsersData, listUsers } from 'sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getMaintenanceDb } from '#/db/db';
import { mockPastIsoDate } from '#/mocks';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { defaultHeaders } from '../fixtures';
import { createSystemAdminUser, createTestOrganization, createTestSession, expectRejection, insertPasskey } from '../helpers';
import { assumeMembersReadPeople } from '../members-read-people';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

assumeMembersReadPeople();

/** Only a system admin sees who holds a system role: a role field, filter or sort would list the system admins. */
describe('System roles in the user list', async () => {
  const call = await createAppClient();
  let member: { id: string; sessionCookie: string };
  let sysAdmin: { id: string; sessionCookie: string };

  const readUsers = (as: { sessionCookie: string }, query?: ListUsersData['query']) =>
    call(listUsers, { query, headers: { ...defaultHeaders, Cookie: as.sessionCookie } });

  beforeAll(async () => {
    // A system admin lists every user: a user left by an earlier file in this worker would join the lists below.
    await clearSecurityTestData();
    const organization = await createTestOrganization();
    member = await createOrgUser(organization.id, 'role-list-member');
    // The system admin is also a member here: the member's list includes them.
    sysAdmin = await createOrgUser(organization.id, 'role-list-sysadmin');
    await getMaintenanceDb('test setup').insert(systemRolesTable).values({ userId: sysAdmin.id, role: 'admin', createdAt: mockPastIsoDate() });
    // The role counts only for an account with a second factor.
    await insertPasskey(sysAdmin);
  });

  afterAll(async () => await clearSecurityTestData());

  it('must not reveal system admins via the role field of getUsers', async () => {
    const { results } = dataOf(await readUsers(member));
    expect(results.map((user) => user.id)).toContain(sysAdmin.id);
    for (const user of results) expect(user).not.toHaveProperty('role');
  });

  it('must not list system admins via the role filter or sort of getUsers', async () => {
    const queries: ListUsersData['query'][] = [{ role: 'admin' }, { orderBy: 'role desc' }];
    for (const query of queries) {
      const rejected = await readUsers(member, query);
      await expectRejection(rejected, 403, 'forbidden', JSON.stringify(query));
      expect(rejected.error).not.toHaveProperty('results');
    }
  });

  it('returns, filters and sorts by the system role for a system admin (positive control)', async () => {
    const all = dataOf(await readUsers(sysAdmin));
    const roleOf = (id: string) => all.results.find((user) => user.id === id)?.role;
    expect(roleOf(sysAdmin.id)).toBe('admin');
    expect(roleOf(member.id)).toBeNull();

    const admins = dataOf(await readUsers(sysAdmin, { role: 'admin' }));
    expect(admins.results.map((user) => user.id)).toEqual([sysAdmin.id]);

    const sorted = dataOf(await readUsers(sysAdmin, { orderBy: 'role asc' }));
    expect(sorted.results[0]?.id).toBe(sysAdmin.id);
  });

  it('lists every user for a system admin who belongs to no organization', async () => {
    const admin = await createSystemAdminUser('role-list-sysadmin-no-org@security-test.com');
    const { results } = dataOf(await readUsers({ sessionCookie: await createTestSession(admin) }));
    expect(results.map((user) => user.id)).toContain(member.id);
  });
});

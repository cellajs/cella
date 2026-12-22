// review:unreviewed

import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { createConnection, deleteConnection, getMe, listConnections, updateConnection } from 'sdk';
import { nanoidTenant } from 'shared/utils/nanoid';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { clearSessionCache } from '#/middlewares/guard/session-cache';
import { isFederationConfigured } from '#/modules/auth/core/federations/federations';
import { identitiesTable } from '#/modules/user/identities-db';
import { defaultHeaders } from './fixtures';
import { createSystemAdminUser, createTestOrganization, createTestSession, createTestUser, expectRefusal, linkIdentity } from './helpers';
import { createAppClient, dataOf } from './test-client';
import { clearDatabase, setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey', 'sso'] });

// The test deployment holds no federation client: the mock reports one configured unless a test says otherwise.
vi.mock('#/modules/auth/core/federations/federations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/modules/auth/core/federations/federations')>()),
  isFederationConfigured: vi.fn(() => true),
}));

afterEach(async () => {
  await clearDatabase();
});

const institution = {
  federation: 'surfconext' as const,
  name: 'Hogeschool Utrecht',
  claimValues: ['hu.nl', 'student.hu.nl'],
  idpEntityIds: ['https://idp.hu.nl/students', 'https://idp.hu.nl/employees'],
};

describe('connections, managed per tenant by system admins', async () => {
  const call = await createAppClient();

  const adminHeaders = async () => {
    const admin = await createSystemAdminUser(`connections-${nanoid(8)}@test.com`);
    return { ...defaultHeaders, Cookie: await createTestSession(admin) };
  };

  it('connects an institution to a tenant, pending until the institution activates the app, and lists it', async () => {
    const headers = await adminHeaders();
    const organization = await createTestOrganization();

    const created = await call(createConnection, { path: { tenantId: organization.tenantId }, body: institution, headers });
    expect(created.response.status).toBe(201);
    expect(created.data).toMatchObject({
      tenantId: organization.tenantId,
      kind: 'sso',
      federation: 'surfconext',
      status: 'pending',
      jitProvisioning: false,
      claimValues: ['hu.nl', 'student.hu.nl'],
      config: { idpEntityIds: institution.idpEntityIds },
    });

    const listed = await call(listConnections, { path: { tenantId: organization.tenantId }, headers });
    expect(dataOf(listed).results.map(({ id }) => id)).toEqual([dataOf(created).id]);
  });

  it('refuses a second SSO connection for the same tenant, and a domain another connection accepts', async () => {
    const headers = await adminHeaders();
    const organization = await createTestOrganization();
    expect((await call(createConnection, { path: { tenantId: organization.tenantId }, body: institution, headers })).response.status).toBe(201);

    const again = await call(createConnection, {
      path: { tenantId: organization.tenantId },
      body: { ...institution, claimValues: ['other.nl'] },
      headers,
    });
    await expectRefusal(again, 409, 'resource_already_exists', 'second connection of the tenant');

    const other = await createTestOrganization();
    const taken = await call(createConnection, {
      path: { tenantId: other.tenantId },
      body: { ...institution, claimValues: ['student.hu.nl'] },
      headers,
    });
    await expectRefusal(taken, 409, 'resource_already_exists', 'domain of another tenant');
  });

  // An unknown federation never reaches the API: the SDK refuses a federation the OpenAPI schema does not list.
  it('refuses a federation this deployment holds no client for', async () => {
    const headers = await adminHeaders();
    const organization = await createTestOrganization();

    vi.mocked(isFederationConfigured).mockReturnValueOnce(false);
    const unconfigured = await call(createConnection, { path: { tenantId: organization.tenantId }, body: institution, headers });
    await expectRefusal(unconfigured, 400, 'sso_not_configured');
  });

  it('updates status, domains and provisioning, keeping domains unique across connections', async () => {
    const headers = await adminHeaders();
    const organization = await createTestOrganization();
    const created = dataOf(await call(createConnection, { path: { tenantId: organization.tenantId }, body: institution, headers }));
    const other = await createTestOrganization();
    await call(createConnection, { path: { tenantId: other.tenantId }, body: { ...institution, claimValues: ['uu.nl'] }, headers });

    const path = { tenantId: organization.tenantId, connectionId: created.id };
    const updated = await call(updateConnection, { path, body: { status: 'active', jitProvisioning: false, claimValues: ['hu.nl'] }, headers });
    expect(updated.response.status).toBe(200);
    expect(updated.data).toMatchObject({
      status: 'active',
      jitProvisioning: false,
      claimValues: ['hu.nl'],
      config: { idpEntityIds: institution.idpEntityIds },
    });

    const collision = await call(updateConnection, { path, body: { claimValues: ['uu.nl'] }, headers });
    await expectRefusal(collision, 409, 'resource_already_exists');
  });

  it('stops a session through a connection while the connection is not active, and lets it act after a re-enable', async () => {
    const headers = await adminHeaders();
    const organization = await createTestOrganization();
    const created = dataOf(await call(createConnection, { path: { tenantId: organization.tenantId }, body: institution, headers }));
    const path = { tenantId: organization.tenantId, connectionId: created.id };
    await call(updateConnection, { path, body: { status: 'active' }, headers });

    const student = await createTestUser(`student-${nanoid(8)}@hu.nl`);
    const cookie = await createTestSession(student, { authMethod: 'surfconext', connectionId: path.connectionId });
    const me = async () => (await call(getMe, { headers: { ...defaultHeaders, Cookie: cookie } })).response.status;
    expect(await me()).toBe(200);

    expect((await call(updateConnection, { path, body: { status: 'disabled' }, headers })).response.status).toBe(200);
    // Skips the 10 seconds a process caches a session.
    clearSessionCache();
    expect(await me()).toBe(401);

    await call(updateConnection, { path, body: { status: 'active' }, headers });
    expect(await me()).toBe(200);
  });

  it('deletes a connection once, with its institution accounts and without its LTI ones', async () => {
    const headers = await adminHeaders();
    const organization = await createTestOrganization();
    const created = dataOf(await call(createConnection, { path: { tenantId: organization.tenantId }, body: institution, headers }));
    const path = { tenantId: organization.tenantId, connectionId: created.id };
    const student = await createTestUser(`student-${nanoid(8)}@hu.nl`);
    await linkIdentity(student, { connectionId: created.id });
    const launched = await linkIdentity(student, { kind: 'lti', tenantId: organization.tenantId, connectionId: created.id });

    expect((await call(deleteConnection, { path, headers })).response.status).toBe(204);
    const left = await db.select().from(identitiesTable).where(eq(identitiesTable.userId, student.id));
    expect(left).toEqual([{ ...launched, connectionId: null }]);
    await expectRefusal(await call(deleteConnection, { path, headers }), 404, 'not_found');
  });

  it('answers 404 for a tenant that does not exist', async () => {
    const headers = await adminHeaders();
    // Lowercase: the stock alphabet draws capitals and `_`, which a tenant id never holds.
    const path = { tenantId: `missing-${nanoidTenant()}` };

    await expectRefusal(await call(listConnections, { path, headers }), 404, 'not_found', 'list');
    await expectRefusal(await call(createConnection, { path, body: institution, headers }), 404, 'not_found', 'create');
  });

  it('refuses a member who is no system admin, and every route while the sso method is off', async () => {
    const organization = await createTestOrganization();
    const user = await createTestUser(`member-${nanoid(8)}@test.com`);
    const memberHeaders = { ...defaultHeaders, Cookie: await createTestSession(user) };
    expect((await call(listConnections, { path: { tenantId: organization.tenantId }, headers: memberHeaders })).response.status).toBe(403);

    setTestConfig({ enabledAuthMethods: ['passkey'] });
    onTestFinished(() => setTestConfig({ enabledAuthMethods: ['passkey', 'sso'] }));
    const headers = await adminHeaders();
    await expectRefusal(await call(listConnections, { path: { tenantId: organization.tenantId }, headers }), 400, 'forbidden_auth_method');
  });
});

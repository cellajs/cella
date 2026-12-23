// review:unreviewed

import { eq } from 'drizzle-orm';
import { createServiceAccount, updateMe, updateOrganization, updateServiceAccount } from 'sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { usersTable } from '#/modules/user/user-db';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import { createTestOrganization } from '../helpers';
import { createAppClient, dataOf, type TestResult } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createFactorOrgUser, createOrgUser } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

interface Row {
  route: string;
  /** The update, naming columns the caller may not set beside one they may. */
  send: () => Promise<TestResult>;
  row: () => Promise<Record<string, unknown>>;
  /** The permitted field, as sent: proof that the update ran. */
  changed: Record<string, unknown>;
  /** The columns the caller may not set, with the values they must keep. */
  kept: () => Record<string, unknown>;
}

/** The update schemas' pick is the only barrier: the operations spread the parsed body into the row. */
describe('Columns outside the body pick', async () => {
  const call = await createAppClient();
  let admin: { id: string; email: string; sessionCookie: string };
  let organization: { id: string; createdBy: string | null };
  /** Another organization, its tenant under the same id: an id the foreign keys would take. */
  let otherOrganizationId: string;

  const headers = () => ({ ...defaultHeaders, Cookie: admin.sessionCookie });

  beforeAll(async () => {
    organization = await createTestOrganization();
    admin = await createOrgUser(call, organization.id, 'mass-assignment-admin', adminRole);
    otherOrganizationId = (await createTestOrganization()).id;
  });

  afterAll(async () => await clearSecurityTestData());

  const rows: Row[] = [
    {
      route: 'updateMe',
      send: () =>
        call(updateMe, { body: { givenName: 'Renamed', email: 'taken-over@security-test.com', mfaRequired: true } as never, headers: headers() }),
      row: async () => (await db.select().from(usersTable).where(eq(usersTable.id, admin.id)))[0],
      changed: { givenName: 'Renamed' },
      kept: () => ({ email: admin.email, mfaRequired: false }),
    },
    {
      route: 'updateOrganization',
      send: () =>
        call(updateOrganization, {
          path: { organizationId: organization.id },
          body: {
            name: 'Renamed',
            id: otherOrganizationId,
            organizationId: otherOrganizationId,
            tenantId: otherOrganizationId,
            createdBy: admin.id,
            // The cast sends fields the body's type does not hold.
          } as never,
          headers: headers(),
        }),
      row: async () => (await db.select().from(organizationsTable).where(eq(organizationsTable.id, organization.id)))[0],
      changed: { name: 'Renamed' },
      kept: () => ({ id: organization.id, createdBy: organization.createdBy }),
    },
  ];

  it.each(rows)('must not set a column outside the pick via $route', async ({ send, row, changed, kept }) => {
    const { response } = await send();
    expect(response.status).toBe(200);
    expect(await row()).toMatchObject({ ...changed, ...kept() });
  });

  it('must not let updateServiceAccount move to or set bindings in another organization', async () => {
    const path = { organizationId: organization.id };
    // Creating a service account asks a step-up: the admin needs a passkey.
    const factorAdmin = await createFactorOrgUser(call, organization.id, 'mass-assignment-factor', adminRole);
    const factorHeaders = { ...defaultHeaders, Cookie: factorAdmin.sessionCookie };
    const created = await call(createServiceAccount, { path, body: { name: 'CI bot', role: memberRole }, headers: factorHeaders });
    expect(created.response.status).toBe(201);
    const id = dataOf(created).serviceAccount.id;
    const select = async () => (await db.select().from(serviceAccountsTable).where(eq(serviceAccountsTable.id, id)))[0];
    const before = await select();

    const foreign = await createTestOrganization();
    const binding = { channelType: 'organization', channelId: foreign.id, organizationId: foreign.id, role: adminRole };
    const { response } = await call(updateServiceAccount, {
      path: { ...path, serviceAccountId: id },
      // The cast sends a field the body's type does not hold.
      body: { name: 'Renamed', organizationId: foreign.id, bindings: [binding] } as never,
      headers: factorHeaders,
    });

    expect(response.status).toBe(200);
    expect(await select()).toMatchObject({ name: 'Renamed', organizationId: organization.id, bindings: before.bindings });
  });
});

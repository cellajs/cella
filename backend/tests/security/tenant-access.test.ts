// review:unreviewed

import { eq, sql } from 'drizzle-orm';
import { batchCreateOrganizations, checkOrganizationSlug, updateOrganization } from 'sdk';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { afterAll, describe, expect, it } from 'vitest';
import { baseDb as db, getMaintenanceDb } from '#/db/db';
import { clearTenantCache } from '#/middlewares/guard/tenant-cache';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { defaultHeaders, memberRole } from '../fixtures';
import { createTestOrganization, createTestSession, createTestUser, type ErrorResponse, expectRejection, membersOf, rejectionOf } from '../helpers';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

/** Rejecting a missing, inactive or foreign tenant alike prevents enumeration. */
describe('Tenant access', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');

  /** `getOrganization` sits behind `tenantGuard` alone: the guard is its only barrier. */
  const openOrganization = async (organizationId: string, sessionCookie: string) => {
    const response = await baseApp.request(`/organizations/${organizationId}`, { headers: { ...defaultHeaders, Cookie: sessionCookie } });
    const body: unknown = await response.json();
    return { status: response.status, error: response.ok ? null : (body as ErrorResponse) };
  };

  const setStatus = async (organizationId: string, status: 'active' | 'suspended') => {
    await db.update(tenantsTable).set({ status }).where(eq(tenantsTable.id, organizationId));
    clearTenantCache();
  };

  afterAll(async () => await clearSecurityTestData());

  it('must not tell a missing, an inactive and a foreign tenant apart via tenantGuard', async () => {
    const outsider = await createTestTenant('tenant-access-outsider');
    const foreign = await createTestOrganization();
    const inactive = await createTestOrganization();
    await setStatus(inactive.id, 'suspended');
    // An id that is no UUID reads as a missing tenant.
    const notUuidId = nanoid().slice(0, 6);

    const answers = await Promise.all(
      [generateId(), notUuidId, inactive.id, foreign.id].map((organizationId) => openOrganization(organizationId, outsider.sessionCookie)),
    );
    for (const { status, error } of answers) await expectRejection({ status, body: error }, 403, 'forbidden');
    const [missing, notUuid, inactiveTenant, foreignTenant] = answers.map(({ error }) => rejectionOf(error as ErrorResponse));
    expect(notUuid).toEqual(missing);
    expect(inactiveTenant).toEqual(missing);
    expect(foreignTenant).toEqual(missing);
  });

  it('rejects a member of an inactive tenant as it rejects an outsider, and admits them while it is active (positive control)', async () => {
    const organization = await createTestOrganization();
    const member = await createOrgUser(organization.id, 'tenant-access-member', memberRole);
    expect(await openOrganization(organization.id, member.sessionCookie)).toMatchObject({ status: 200 });

    await setStatus(organization.id, 'suspended');
    const { status, error } = await openOrganization(organization.id, member.sessionCookie);
    expect(status).toBe(403);
    expect(membersOf(error)).toEqual({ resource: 'tenant' });
  });

  it("rejects a tenant's creator without a membership via tenantGuard", async () => {
    const creator = await createTestUser('tenant-access-creator@security-test.com');
    const sessionCookie = await createTestSession(creator);
    // The creator left the organization: creating the tenant grants nothing beyond the membership.
    const id = generateId();
    await db.insert(tenantsTable).values({ id, createdBy: creator.id });
    await db.insert(organizationsTable).values({ ...mockOrganization(), id });

    const { status, error } = await openOrganization(id, sessionCookie);
    await expectRejection({ status, body: error }, 403, 'forbidden');
  });

  // An organization's slug is its name in the URL: another tenant's organization holds it for every caller.
  it("rejects another tenant's organization slug on a create and a rename with 409", async () => {
    const acme = await createTestOrganization();
    const founder = await createTestUser('tenant-access-slug-prober@security-test.com');
    const headers = { ...defaultHeaders, Cookie: await createTestSession(founder) };
    const create = (slug: string) => call(batchCreateOrganizations, { body: [{ id: `temp-${generateId()}`, name: 'Globex', slug }], headers });

    expect(dataOf(await call(checkOrganizationSlug, { body: { slug: acme.slug }, headers }))).toEqual({ available: false });
    await expectRejection(await create(acme.slug), 409, 'slug_exists');

    const [globex] = dataOf(await create('tenant-access-globex')).results;
    const rename = await call(updateOrganization, {
      path: { organizationId: globex.id },
      body: { slug: acme.slug.toUpperCase() },
      headers,
    });
    await expectRejection(rename, 409, 'slug_exists');
  });

  it("must not tell whether another tenant's organization holds a slug via the channel slug check", async () => {
    const acme = await createTestOrganization();
    const prober = await createTestTenant('tenant-access-channel-check');
    const response = await baseApp.request(`/organizations/${prober.organization.id}/channels:check-slug`, {
      method: 'POST',
      headers: { ...defaultHeaders, Cookie: prober.sessionCookie },
      body: JSON.stringify({ slug: acme.slug, entityType: 'organization' }),
    });
    expect(response.status).toBe(400);
  });

  it('must not leave a tenant or an organization behind when the create fails halfway', async () => {
    const creator = await createTestUser('tenant-access-interrupted@security-test.com');
    const sessionCookie = await createTestSession(creator);
    const create = () =>
      call(batchCreateOrganizations, {
        body: [{ id: `temp-${generateId()}`, name: 'Interrupted', slug: 'tenant-access-interrupted' }],
        headers: { ...defaultHeaders, Cookie: sessionCookie },
      });

    // The trigger fails the creator's membership insert after the organization insert, like a lost connection.
    const maintenanceDb = getMaintenanceDb('test trigger');
    await maintenanceDb.execute(
      sql.raw(`
        CREATE OR REPLACE FUNCTION test_fail_membership_insert() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'membership insert rejected by a test trigger'; END $$;
        CREATE TRIGGER test_fail_membership_insert BEFORE INSERT ON memberships
          FOR EACH ROW WHEN (NEW.user_id = '${creator.id}') EXECUTE FUNCTION test_fail_membership_insert();
      `),
    );
    try {
      expect((await create()).response.status).toBe(500);
    } finally {
      await maintenanceDb.execute(
        sql.raw('DROP TRIGGER IF EXISTS test_fail_membership_insert ON memberships; DROP FUNCTION IF EXISTS test_fail_membership_insert();'),
      );
    }

    // A retry after the failure creates one tenant: the failed create left none to pile up.
    expect(await db.select().from(tenantsTable).where(eq(tenantsTable.createdBy, creator.id))).toEqual([]);
    expect(await db.select().from(organizationsTable).where(eq(organizationsTable.createdBy, creator.id))).toEqual([]);
    expect((await create()).response.status).toBe(201);
    expect(await db.select().from(tenantsTable).where(eq(tenantsTable.createdBy, creator.id))).toHaveLength(1);
  });
});

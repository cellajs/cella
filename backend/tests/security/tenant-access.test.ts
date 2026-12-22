// review:unreviewed

import { eq, sql } from 'drizzle-orm';
import { batchCreateOrganizations } from 'sdk';
import { zCheckSlugResponse } from 'sdk/zod.gen';
import { generateId } from 'shared/utils/entity-id';
import { nanoidTenant } from 'shared/utils/nanoid';
import { afterAll, describe, expect, it } from 'vitest';
import { baseDb as db, getMaintenanceDb } from '#/db/db';
import { clearTenantCache } from '#/middlewares/guard/tenant-cache';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { defaultHeaders, memberRole } from '../fixtures';
import { createTestOrganization, createTestSession, createTestUser, type ErrorResponse, expectRefusal, membersOf, refusalOf } from '../helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

/** Tenant ids are six characters: refusing a missing, inactive or foreign tenant alike prevents enumeration. */
describe('Tenant access', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');

  /** The route sits behind `tenantGuard` alone: the guard is its only barrier. */
  const checkSlug = async (tenantId: string, sessionCookie: string, slug = 'tenant-access-free-slug') => {
    const response = await baseApp.request(`/tenants/${tenantId}:check-slug`, {
      method: 'POST',
      headers: { ...defaultHeaders, Cookie: sessionCookie },
      body: JSON.stringify({ slug, entityType: 'organization' }),
    });
    const body: unknown = await response.json();
    return {
      status: response.status,
      available: response.ok ? zCheckSlugResponse.parse(body).available : null,
      error: response.ok ? null : (body as ErrorResponse),
    };
  };

  const setStatus = async (tenantId: string, status: 'active' | 'suspended') => {
    await db.update(tenantsTable).set({ status }).where(eq(tenantsTable.id, tenantId));
    clearTenantCache();
  };

  /** A tenant created by `createdBy`, who is no member of it or its organization. */
  const createdTenant = async (createdBy: string, withOrganization: boolean) => {
    const [tenant] = await db.insert(tenantsTable).values({ createdBy }).returning();
    if (withOrganization) await db.insert(organizationsTable).values({ ...mockOrganization(), tenantId: tenant.id });
    return tenant;
  };

  afterAll(async () => await clearSecurityTestData());

  it('must not tell a missing, an inactive and a foreign tenant apart via tenantGuard', async () => {
    const outsider = await createTestTenant(call, 'tenant-access-outsider');
    const foreign = await createTestOrganization();
    const inactive = await createTestOrganization();
    await setStatus(inactive.tenantId, 'suspended');
    let missingTenantId = nanoidTenant();
    while ((await db.select().from(tenantsTable).where(eq(tenantsTable.id, missingTenantId))).length) {
      missingTenantId = nanoidTenant();
    }

    const answers = await Promise.all(
      [missingTenantId, inactive.tenantId, foreign.tenantId].map((tenantId) => checkSlug(tenantId, outsider.sessionCookie)),
    );
    for (const { status, error } of answers) await expectRefusal({ status, body: error }, 403, 'forbidden');
    const [missing, inactiveTenant, foreignTenant] = answers.map(({ error }) => refusalOf(error as ErrorResponse));
    expect(inactiveTenant).toEqual(missing);
    expect(foreignTenant).toEqual(missing);
  });

  it('refuses a member of an inactive tenant as it refuses an outsider, and admits them while it is active (positive control)', async () => {
    const organization = await createTestOrganization();
    const member = await createOrgUser(call, organization.tenantId, organization.id, 'tenant-access-member', memberRole);
    expect(await checkSlug(organization.tenantId, member.sessionCookie)).toMatchObject({ status: 200, available: true });

    await setStatus(organization.tenantId, 'suspended');
    const { status, error } = await checkSlug(organization.tenantId, member.sessionCookie);
    expect(status).toBe(403);
    expect(membersOf(error)).toEqual({ resource: 'tenant' });
  });

  it("must not keep the creator's access to a tenant after it has its organization via tenantGuard", async () => {
    const creator = await createTestUser('tenant-access-creator@security-test.com');
    const sessionCookie = await createTestSession(creator);
    // The creator left the organization, or never joined it: the foothold must not outlive the bootstrap.
    const tenant = await createdTenant(creator.id, true);

    const { status, error } = await checkSlug(tenant.id, sessionCookie);
    await expectRefusal({ status, body: error }, 403, 'forbidden');
  });

  it('admits the creator to bootstrap a tenant that has no organization yet (positive control)', async () => {
    const creator = await createTestUser('tenant-access-founder@security-test.com');
    const sessionCookie = await createTestSession(creator);
    const tenant = await createdTenant(creator.id, false);

    expect(await checkSlug(tenant.id, sessionCookie)).toMatchObject({ status: 200, available: true });
    const { response } = await call(batchCreateOrganizations, {
      path: { tenantId: tenant.id },
      body: [{ id: `temp-${generateId()}`, name: 'Founded', slug: 'tenant-access-founded' }],
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });
    expect(response.status).toBe(201);
  });

  // The template's only channel type is the organization: Globex is a tenant without an organization yet.
  it("must not tell another tenant's channel slug via ~check-slug or a create", async () => {
    const acme = await createTestOrganization();
    const founder = await createTestUser('tenant-access-slug-prober@security-test.com');
    const sessionCookie = await createTestSession(founder);
    const globex = await createdTenant(founder.id, false);

    expect(await checkSlug(globex.id, sessionCookie, acme.slug)).toMatchObject({ status: 200, available: true });
    const { response, data } = await call(batchCreateOrganizations, {
      path: { tenantId: globex.id },
      body: [{ id: `temp-${generateId()}`, name: 'Globex', slug: acme.slug }],
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });
    expect(response.status).toBe(201);
    expect(data).toMatchObject({ results: [{ slug: acme.slug, tenantId: globex.id }], refusedIds: [] });
  });

  it("must not leave the tenant's one organization without its creator when the create fails halfway", async () => {
    const creator = await createTestUser('tenant-access-interrupted@security-test.com');
    const sessionCookie = await createTestSession(creator);
    const tenant = await createdTenant(creator.id, false);
    const create = () =>
      call(batchCreateOrganizations, {
        path: { tenantId: tenant.id },
        body: [{ id: `temp-${generateId()}`, name: 'Interrupted', slug: 'tenant-access-interrupted' }],
        headers: { ...defaultHeaders, Cookie: sessionCookie },
      });

    // The trigger fails the creator's membership insert after the organization insert, like a lost connection.
    const maintenanceDb = getMaintenanceDb('test trigger');
    await maintenanceDb.execute(
      sql.raw(`
        CREATE OR REPLACE FUNCTION test_fail_membership_insert() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'membership insert refused by a test trigger'; END $$;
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

    expect(await db.select().from(organizationsTable).where(eq(organizationsTable.tenantId, tenant.id))).toEqual([]);
    expect((await create()).response.status).toBe(201);
  });
});

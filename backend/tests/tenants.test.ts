// review:unreviewed

import { eq } from 'drizzle-orm';
import { type BatchCreateOrganizationsData, batchCreateOrganizations, listTenants, updateTenant } from 'sdk';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { mailer } from '#/lib/mailer';
import { deletedStorageTable } from '#/modules/entities/deleted-storage-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { removeDueTenants } from '#/modules/tenants/operations/remove-due-tenants';
import { defaultRestrictions } from '#/modules/tenants/tenant-restrictions';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { defaultHeaders, overrideConfig } from './fixtures';
import { createSystemAdminUser, createTestOrganization, createTestSession, createTestUser, expectRejection } from './helpers';
import { createAppClient, dataOf } from './test-client';
import { clearDatabase } from './test-utils';

// Each test signs in a system admin of its own; a system admin left behind shows up in the next file's user lists.
afterEach(async () => await clearDatabase());

/** A create body of one organization with a slug of its own. */
const newOrganization = (): BatchCreateOrganizationsData['body'] => [{ id: `temp-${generateId()}`, name: 'New', slug: `new-${nanoid(8)}` }];

/** A tenant response merges stored restrictions with the defaults: one stale row cannot fail a whole list. */
describe('tenant responses with stored restrictions that lack a field', async () => {
  const call = await createAppClient();

  /** A system admin session, and a tenant stored before `allowUnregisteredClients` existed. */
  const staleTenant = async () => {
    const admin = await createSystemAdminUser(`tenants-${nanoid(8)}@test.com`);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };
    const { quotas, rateLimits } = defaultRestrictions();
    const organization = await createTestOrganization();
    const [tenant] = await db
      .update(tenantsTable)
      .set({ restrictions: { quotas, rateLimits } })
      .where(eq(tenantsTable.id, organization.id))
      .returning();
    return { tenant, slug: organization.slug, headers };
  };

  it('lists a tenant with the default for a missing restriction', async () => {
    const { tenant, slug, headers } = await staleTenant();

    const listed = await call(listTenants, { query: { q: slug }, headers });

    // The SDK validates the response like the frontend: a missing field fails the whole list.
    expect(listed.error).toBeUndefined();
    expect(listed.response.status).toBe(200);
    const { results: items } = dataOf(listed);
    expect(items.map(({ id }) => id)).toEqual([tenant.id]);
    expect(items[0].restrictions).toEqual(defaultRestrictions());
  });

  it('updates a tenant and responds with the default for a missing restriction', async () => {
    const { tenant, headers } = await staleTenant();
    const quotas = { ...defaultRestrictions().quotas, attachment: 7 };

    const restated = await call(updateTenant, { path: { tenantId: tenant.id }, body: { status: 'active' }, headers });
    const requoted = await call(updateTenant, { path: { tenantId: tenant.id }, body: { restrictions: { quotas } }, headers });

    expect(dataOf(restated).restrictions).toEqual(defaultRestrictions());
    expect(dataOf(requoted).restrictions).toEqual({ ...defaultRestrictions(), quotas });
    // The update merges onto the stored restrictions: a field the row lacks stays decided by the config.
    const [stored] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, tenant.id));
    expect(stored.restrictions).toEqual({ quotas, rateLimits: defaultRestrictions().rateLimits });
  });
});

describe('tenant responses with the organization the tenant holds', async () => {
  const call = await createAppClient();

  const adminHeaders = async () => {
    const admin = await createSystemAdminUser(`tenants-${nanoid(8)}@test.com`);
    return { ...defaultHeaders, Cookie: await createTestSession(admin) };
  };

  it('lists and updates a tenant together with its organization', async () => {
    const headers = await adminHeaders();
    const organization = await createTestOrganization();

    const updated = await call(updateTenant, { path: { tenantId: organization.id }, body: { status: 'active' }, headers });
    const listed = await call(listTenants, { query: { q: organization.slug }, headers });

    const expected = {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      thumbnailUrl: organization.thumbnailUrl,
      entityType: 'organization',
    };
    expect(dataOf(updated).organization).toEqual(expected);
    expect(dataOf(listed).results.map((tenant) => tenant.organization)).toEqual([expected]);
  });
});

/** A new tenant follows the running config, not the column default `pnpm generate` froze into a migration. */
describe('restrictions of a new tenant', async () => {
  const call = await createAppClient();

  it.each([false, true])(
    'must not take restrictions other than the running config states: unregistered clients %s',
    async (allowUnregisteredClients) => {
      const { quotas } = appConfig.defaultRestrictions;
      onTestFinished(overrideConfig(appConfig.defaultRestrictions, { allowUnregisteredClients, quotas: { ...quotas, serviceAccount: 7 } }));
      const admin = await createSystemAdminUser(`new-tenant-${nanoid(8)}@test.com`);
      const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };

      const [{ slug }] = dataOf(await call(batchCreateOrganizations, { body: newOrganization(), headers })).results;
      const [{ restrictions }] = dataOf(await call(listTenants, { query: { q: slug }, headers })).results;
      expect(restrictions.allowUnregisteredClients).toBe(allowUnregisteredClients);
      expect(restrictions.quotas.serviceAccount).toBe(7);
    },
  );

  it('must not freeze the config into a tenant through an update of one restriction', async () => {
    const admin = await createSystemAdminUser(`tenants-${nanoid(8)}@test.com`);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };
    const { id, slug } = await createTestOrganization();

    const updated = await call(updateTenant, { path: { tenantId: id }, body: { restrictions: { quotas: { apiKey: 9 } } }, headers });

    expect(updated.error).toBeUndefined();
    const [stored] = await db.select({ restrictions: tenantsTable.restrictions }).from(tenantsTable).where(eq(tenantsTable.id, id));
    expect(stored.restrictions).toEqual({ quotas: { apiKey: 9 } });

    const { quotas, allowUnregisteredClients } = appConfig.defaultRestrictions;
    onTestFinished(
      overrideConfig(appConfig.defaultRestrictions, {
        allowUnregisteredClients: !allowUnregisteredClients,
        quotas: { ...quotas, serviceAccount: 7 },
      }),
    );
    const listed = await call(listTenants, { query: { q: slug }, headers });

    const [{ restrictions }] = dataOf(listed).results;
    expect(restrictions.quotas).toMatchObject({ apiKey: 9, serviceAccount: 7 });
    expect(restrictions.allowUnregisteredClients).toBe(!allowUnregisteredClients);
  });
});

/** Each tenant costs a slug, a membership, a points budget and email: the tenants one user creates are capped. */
describe('self-service tenants per user', async () => {
  const call = await createAppClient();

  it('must not let one user create more tenants than the cap, also in a parallel burst', async () => {
    const cap = 2;
    onTestFinished(overrideConfig(appConfig, { selfServiceTenantsPerUser: cap }));
    const user = await createTestUser(`tenant-cap-${nanoid(8)}@test.com`);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };
    const create = () => call(batchCreateOrganizations, { body: newOrganization(), headers });

    // A parallel burst takes the count one request at a time: the creates past the cap are rejected.
    const burst = await Promise.all(Array.from({ length: 5 }, create));
    expect(burst.map(({ response }) => response.status).sort()).toEqual([201, 201, 403, 403, 403]);

    await expectRejection(await create(), 403, 'restrict_by_app');
    expect(await db.select({ id: tenantsTable.id }).from(tenantsTable).where(eq(tenantsTable.createdBy, user.id))).toHaveLength(cap);
  });
});

/** A deleted tenant stays restorable for `deletedDays`; the sweep removes it and its contents after that. */
describe('deleted-tenant sweep', () => {
  const deletedDaysAgo = async (days: number, status: 'deleted' | 'active' = 'deleted') => {
    const organization = await createTestOrganization();
    const statusChangedAt = new Date(Date.now() - days * 86_400_000).toISOString();
    await db.update(tenantsTable).set({ status, statusChangedAt }).where(eq(tenantsTable.id, organization.id));
    return organization;
  };
  const tenantExists = async (id: string) => (await db.select().from(tenantsTable).where(eq(tenantsTable.id, id))).length === 1;

  it('removes a tenant deleted longer than the period with its organization, and keeps the rest', async () => {
    const period = appConfig.retention.deletedDays;
    const expired = await deletedDaysAgo(period + 1);
    const recent = await deletedDaysAgo(period - 1);
    const active = await deletedDaysAgo(period + 1, 'active');
    vi.mocked(mailer.sendEmails).mockClear();

    await removeDueTenants();

    expect(await tenantExists(expired.id)).toBe(false);
    expect(await db.select().from(organizationsTable).where(eq(organizationsTable.id, expired.id))).toHaveLength(0);
    expect(await db.select().from(deletedStorageTable).where(eq(deletedStorageTable.entityId, expired.id))).toHaveLength(1);
    expect(await tenantExists(recent.id)).toBe(true);
    expect(await tenantExists(active.id)).toBe(true);
    const emailed = vi.mocked(mailer.sendEmails).mock.calls.map(([, statics]) => (statics as { organizationId: string }).organizationId);
    expect(emailed).toEqual([expired.id]);
  });

  it('keeps a tenant restored after the sweep listed it', async () => {
    const period = appConfig.retention.deletedDays;
    const ids = [(await deletedDaysAgo(period + 1)).id, (await deletedDaysAgo(period + 1)).id];
    let restored = '';
    // A system admin restores the other tenant during the first removal's email, before the sweep reaches it.
    vi.mocked(mailer.sendEmails)
      .mockClear()
      .mockImplementationOnce(async (_template, statics) => {
        restored = ids.find((id) => id !== (statics as { organizationId: string }).organizationId) ?? '';
        await db.update(tenantsTable).set({ status: 'active' }).where(eq(tenantsTable.id, restored));
      });

    expect(await removeDueTenants()).toBe(1);
    expect(await tenantExists(restored)).toBe(true);
    expect(vi.mocked(mailer.sendEmails)).toHaveBeenCalledTimes(1);
  });
});

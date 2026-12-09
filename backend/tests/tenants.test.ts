import { eq } from 'drizzle-orm';
import { batchCreateOrganizations, createTenant, listTenants, type Tenant, updateTenant } from 'sdk';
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
import type { Restrictions } from '#/modules/tenants/tenants-schema';
import { defaultHeaders, overrideConfig } from './fixtures';
import { createSystemAdminUser, createTestOrganization, createTestSession, createTestUser, expectRefusal } from './helpers';
import { createAppClient } from './test-client';
import { clearDatabase } from './test-utils';

// Each test signs in a system admin of its own; a system admin left behind shows up in the next file's user lists.
afterEach(async () => await clearDatabase());

/** A tenant response merges stored restrictions with the defaults: one stale row cannot fail a whole list. */
describe('tenant responses with stored restrictions that lack a field', async () => {
  const call = await createAppClient();

  /** A system admin session, and a tenant stored before `allowUnregisteredClients` existed. */
  const staleTenant = async () => {
    const admin = await createSystemAdminUser(`tenants-${nanoid(8)}@test.com`);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };
    const { quotas, rateLimits } = defaultRestrictions();
    const name = `Stale tenant ${nanoid(8)}`;
    const [tenant] = await db.insert(tenantsTable).values({ name, restrictions: { quotas, rateLimits } }).returning();
    return { tenant, headers };
  };

  it('lists a tenant with the default for a missing restriction', async () => {
    const { tenant, headers } = await staleTenant();

    const { data, error, response } = await call(listTenants, { query: { q: tenant.name }, headers });

    // The SDK validates the response like the frontend: a missing field fails the whole list.
    expect(error).toBeUndefined();
    expect(response.status).toBe(200);
    const { results: items } = data as { results: { id: string; restrictions: Restrictions }[] };
    expect(items.map(({ id }) => id)).toEqual([tenant.id]);
    expect(items[0].restrictions).toEqual(defaultRestrictions());
  });

  it('updates a tenant and answers with the default for a missing restriction', async () => {
    const { tenant, headers } = await staleTenant();
    const quotas = { ...defaultRestrictions().quotas, organization: 7 };

    const renamed = await call(updateTenant, { path: { tenantId: tenant.id }, body: { name: 'Renamed' }, headers });
    const requoted = await call(updateTenant, { path: { tenantId: tenant.id }, body: { restrictions: { quotas } }, headers });

    expect(renamed.error).toBeUndefined();
    expect(requoted.error).toBeUndefined();
    expect((renamed.data as { restrictions: Restrictions }).restrictions).toEqual(defaultRestrictions());
    expect((requoted.data as { restrictions: Restrictions }).restrictions).toEqual({ ...defaultRestrictions(), quotas });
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
    const name = `Held tenant ${nanoid(8)}`;

    const updated = await call(updateTenant, { path: { tenantId: organization.tenantId }, body: { name }, headers });
    const listed = await call(listTenants, { query: { q: name }, headers });

    const expected = {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      thumbnailUrl: organization.thumbnailUrl,
      entityType: 'organization',
    };
    expect(updated.error).toBeUndefined();
    expect(listed.error).toBeUndefined();
    expect((updated.data as Tenant).organization).toEqual(expected);
    expect((listed.data as { results: Tenant[] }).results.map((tenant) => tenant.organization)).toEqual([expected]);
  });

  it('answers a self-created tenant without an organization', async () => {
    const headers = await adminHeaders();

    const created = await call(createTenant, { body: { name: `Own tenant ${nanoid(8)}` }, headers });
    // A retry reuses the orphan tenant.
    const retried = await call(createTenant, { body: { name: `Own tenant ${nanoid(8)}` }, headers });

    expect(created.error).toBeUndefined();
    expect((created.data as Tenant).organization).toBeNull();
    expect((retried.data as Tenant).id).toBe((created.data as Tenant).id);
    expect((retried.data as Tenant).organization).toBeNull();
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
      const user = await createTestUser(`new-tenant-${nanoid(8)}@test.com`);
      const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };

      const created = await call(createTenant, { body: { name: `New tenant ${nanoid(8)}` }, headers });

      expect(created.error).toBeUndefined();
      const { restrictions } = created.data as Tenant;
      expect(restrictions.allowUnregisteredClients).toBe(allowUnregisteredClients);
      expect(restrictions.quotas.serviceAccount).toBe(7);
    },
  );

  it('must not freeze the config into a tenant through an update of one restriction', async () => {
    const admin = await createSystemAdminUser(`tenants-${nanoid(8)}@test.com`);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };
    const { tenantId } = await createTestOrganization();
    const name = `Requoted tenant ${nanoid(8)}`;

    const updated = await call(updateTenant, { path: { tenantId }, body: { name, restrictions: { quotas: { apiKey: 9 } } }, headers });

    expect(updated.error).toBeUndefined();
    const [stored] = await db.select({ restrictions: tenantsTable.restrictions }).from(tenantsTable).where(eq(tenantsTable.id, tenantId));
    expect(stored.restrictions).toEqual({ quotas: { apiKey: 9 } });

    const { quotas, allowUnregisteredClients } = appConfig.defaultRestrictions;
    onTestFinished(
      overrideConfig(appConfig.defaultRestrictions, {
        allowUnregisteredClients: !allowUnregisteredClients,
        quotas: { ...quotas, serviceAccount: 7 },
      }),
    );
    const listed = await call(listTenants, { query: { q: name }, headers });

    const [{ restrictions }] = (listed.data as { results: Tenant[] }).results;
    expect(restrictions.quotas).toMatchObject({ apiKey: 9, serviceAccount: 7 });
    expect(restrictions.allowUnregisteredClients).toBe(!allowUnregisteredClients);
  });
});

/** Each tenant costs a slug, a membership, a points budget and email: the tenants one user creates are capped. */
describe('self-service tenants per user', async () => {
  const call = await createAppClient();

  it('must not let one user create more tenants than the cap via createTenant then batchCreateOrganizations', async () => {
    const cap = 2;
    onTestFinished(overrideConfig(appConfig, { selfServiceTenantsPerUser: cap }));
    const user = await createTestUser(`tenant-cap-${nanoid(8)}@test.com`);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };
    const createdByUser = () => db.select({ id: tenantsTable.id }).from(tenantsTable).where(eq(tenantsTable.createdBy, user.id));
    const createOrganization = async (tenantId: string) => {
      const body = [{ id: `temp-${generateId()}`, name: 'Capped', slug: `capped-${nanoid(8)}` }];
      expect((await call(batchCreateOrganizations, { path: { tenantId }, body, headers })).response.status).toBe(201);
    };

    // A parallel burst takes the count one request at a time: the first creates a tenant, the rest reuse it.
    const burst = await Promise.all(Array.from({ length: 5 }, (_, n) => call(createTenant, { body: { name: `Burst ${n}` }, headers })));
    expect(burst.map(({ response }) => response.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(burst.map(({ data }) => (data as Tenant).id)).size).toBe(1);
    await createOrganization((burst[0].data as Tenant).id);

    const second = await call(createTenant, { body: { name: 'Second' }, headers });
    expect(second.response.status).toBe(201);
    await createOrganization((second.data as Tenant).id);

    await expectRefusal(await call(createTenant, { body: { name: 'Past the cap' }, headers }), 403, 'restrict_by_app');
    expect(await createdByUser()).toHaveLength(cap);
  });
});

/** A deleted tenant stays restorable for `deletedTenantDays`; the sweep removes it and its contents after that. */
describe('deleted-tenant sweep', () => {
  const deletedDaysAgo = async (days: number, status: 'deleted' | 'active' = 'deleted') => {
    const organization = await createTestOrganization();
    const statusChangedAt = new Date(Date.now() - days * 86_400_000).toISOString();
    await db.update(tenantsTable).set({ status, statusChangedAt }).where(eq(tenantsTable.id, organization.tenantId));
    return organization;
  };
  const tenantExists = async (id: string) => (await db.select().from(tenantsTable).where(eq(tenantsTable.id, id))).length === 1;

  it('removes a tenant deleted longer than the period with its organization, and keeps the rest', async () => {
    const period = appConfig.retention.deletedTenantDays;
    const expired = await deletedDaysAgo(period + 1);
    const recent = await deletedDaysAgo(period - 1);
    const active = await deletedDaysAgo(period + 1, 'active');
    vi.mocked(mailer.sendEmails).mockClear();

    await removeDueTenants();

    expect(await tenantExists(expired.tenantId)).toBe(false);
    expect(await db.select().from(organizationsTable).where(eq(organizationsTable.id, expired.id))).toHaveLength(0);
    expect(await db.select().from(deletedStorageTable).where(eq(deletedStorageTable.entityId, expired.id))).toHaveLength(1);
    expect(await tenantExists(recent.tenantId)).toBe(true);
    expect(await tenantExists(active.tenantId)).toBe(true);
    const emailed = vi.mocked(mailer.sendEmails).mock.calls.map(([, statics]) => (statics as { tenantId: string }).tenantId);
    expect(emailed).toEqual([expired.tenantId]);
  });

  it('keeps a tenant restored after the sweep listed it', async () => {
    const period = appConfig.retention.deletedTenantDays;
    const tenantIds = [(await deletedDaysAgo(period + 1)).tenantId, (await deletedDaysAgo(period + 1)).tenantId];
    let restored = '';
    // A system admin restores the other tenant during the first removal's email, before the sweep reaches it.
    vi.mocked(mailer.sendEmails)
      .mockClear()
      .mockImplementationOnce(async (_template, statics) => {
        restored = tenantIds.find((id) => id !== (statics as { tenantId: string }).tenantId) ?? '';
        await db.update(tenantsTable).set({ status: 'active' }).where(eq(tenantsTable.id, restored));
      });

    expect(await removeDueTenants()).toBe(1);
    expect(await tenantExists(restored)).toBe(true);
    expect(vi.mocked(mailer.sendEmails)).toHaveBeenCalledTimes(1);
  });
});

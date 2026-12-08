import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '#/core/context';
import { baseDb, type DbOrTx } from '#/db/db';
import { tenantContext, tenantRead } from '#/db/tenant-context';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { membershipActorVars } from '#/permissions/access';
import { createAppClient } from '../test-client';
import { clearSecurityTestData, createTestTenant } from './helpers';

const tenantOfTransaction = async (db: DbOrTx) => {
  const { rows } = await db.execute<{ tenantId: string }>(sql`SELECT current_setting('app.tenant_id') AS "tenantId"`);
  return rows[0].tenantId;
};

/** A client's organization id only selects among the tenants its actor is admitted to (MULTI_TENANCY.md, Tenant helpers). */
describe('the organization selector of the tenant helpers', async () => {
  const call = await createAppClient();
  let acmeOrganizationId: string;
  let acmeTenantId: string;
  let ada: ActorContext;
  let mallory: ActorContext;

  // A route without tenantGuard hands the helpers its actor alone; the tenant model and preconditions stay absent (test mock).
  const contextOf = async (userId: string, ownTenantId: string) =>
    ({
      var: {
        db: baseDb,
        tenantId: ownTenantId,
        ...membershipActorVars(userId, await findMembershipsByUserIds({ var: { db: baseDb } }, { userIds: [userId] })),
      },
    }) as unknown as ActorContext;

  beforeAll(async () => {
    const acme = await createTestTenant(call, 'selector-acme');
    const globex = await createTestTenant(call, 'selector-globex');
    acmeOrganizationId = acme.organization.id;
    acmeTenantId = acme.tenantId;
    ada = await contextOf(acme.user.id, acme.tenantId);
    mallory = await contextOf(globex.user.id, globex.tenantId);
  });

  afterAll(async () => await clearSecurityTestData());

  it("refuses Mallory Acme's organization with 404 before any read or write", async () => {
    const fn = vi.fn(async () => {});
    await expect(tenantRead(mallory, fn, { organizationId: acmeOrganizationId })).rejects.toMatchObject({ status: 404 });
    await expect(tenantContext(mallory, fn, { organizationId: acmeOrganizationId })).rejects.toMatchObject({ status: 404 });
    expect(fn).not.toHaveBeenCalled();
  });

  it("opens Acme's tenant for Acme's admin (positive control)", async () => {
    const opened = await tenantRead(ada, (readCtx) => tenantOfTransaction(readCtx.var.db), { organizationId: acmeOrganizationId });
    expect(opened).toBe(acmeTenantId);
  });
});

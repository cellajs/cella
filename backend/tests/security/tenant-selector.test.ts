// review:unreviewed

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '#/core/context';
import { baseDb, type DbOrTx } from '#/db/db';
import { tenantRead } from '#/db/tenant-transaction';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { membershipActorVars } from '#/permissions/access';
import { createAppClient } from '../test-client';
import { clearSecurityTestData, createTestTenant } from './helpers';

const organizationOfTransaction = async (db: DbOrTx) => {
  const { rows } = await db.execute<{ organizationId: string }>(sql`SELECT current_setting('app.organization_id') AS "organizationId"`);
  return rows[0].organizationId;
};

/** A client's organization id only selects among the tenants its actor is admitted to. */
describe('the organization selector of the tenant helpers', async () => {
  const call = await createAppClient();
  let acmeOrganizationId: string;
  let ada: ActorContext;
  let mallory: ActorContext;

  // Test mock: a route without `tenantGuard` hands the helpers its actor alone, with no tenant model or preconditions.
  const contextOf = async (userId: string, ownOrganizationId: string) =>
    ({
      var: {
        db: baseDb,
        organizationId: ownOrganizationId,
        ...membershipActorVars(userId, await findMembershipsByUserIds({ var: { db: baseDb } }, { userIds: [userId] })),
      },
    }) as unknown as ActorContext;

  beforeAll(async () => {
    const acme = await createTestTenant(call, 'selector-acme');
    const globex = await createTestTenant(call, 'selector-globex');
    acmeOrganizationId = acme.organization.id;
    ada = await contextOf(acme.user.id, acme.organization.id);
    mallory = await contextOf(globex.user.id, globex.organization.id);
  });

  afterAll(async () => await clearSecurityTestData());

  it("refuses Mallory Acme's organization with 404 before any read", async () => {
    const fn = vi.fn(async () => {});
    await expect(tenantRead(mallory, fn, { organizationId: acmeOrganizationId })).rejects.toMatchObject({ status: 404 });
    expect(fn).not.toHaveBeenCalled();
  });

  it("opens Acme's tenant for Acme's admin (positive control)", async () => {
    const opened = await tenantRead(ada, (readCtx) => organizationOfTransaction(readCtx.var.db), { organizationId: acmeOrganizationId });
    expect(opened).toBe(acmeOrganizationId);
  });
});

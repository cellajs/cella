// review status:unreviewed

import { eq } from 'drizzle-orm';
import { batchCreateOrganizations, createTenant, type Tenant } from 'sdk';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { defaultHeaders } from './fixtures';
import { createTestOrganization, createTestSession, createTestUser } from './helpers';
import { createAppClient } from './test-client';
import { clearDatabase } from './test-utils';

afterEach(async () => await clearDatabase());

describe('one organization per tenant', () => {
  it('rejects a second organization in the same tenant', async () => {
    const org = await createTestOrganization();

    // A second org pinned to the same tenant must violate organizations_tenant_id_key.
    const second = mockOrganization();
    await expect(db.insert(organizationsTable).values({ ...second, tenantId: org.tenantId })).rejects.toThrow();
  });

  it('must not answer two creates of one tenant at once with a second organization or a server error', async () => {
    const call = await createAppClient();
    const user = await createTestUser(`one-org-${nanoid(8)}@test.com`);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };
    const tenant = (await call(createTenant, { headers })).data as Tenant;
    const create = () => {
      const organization = { id: `temp-${generateId()}`, name: 'Twice', slug: `twice-${nanoid(8)}` };
      return call(batchCreateOrganizations, { path: { tenantId: tenant.id }, body: [organization], headers });
    };

    const statuses = (await Promise.all([create(), create()])).map(({ response }) => response.status).sort();

    // The second meets the operation's check (403) or the unique index (409), whichever its timing reaches.
    expect(statuses[0]).toBe(201);
    expect([403, 409]).toContain(statuses[1]);
    expect(await db.select({ id: organizationsTable.id }).from(organizationsTable).where(eq(organizationsTable.tenantId, tenant.id))).toHaveLength(1);
  });

  it('allows one organization per distinct tenant', async () => {
    const a = await createTestOrganization();
    const b = await createTestOrganization();
    expect(a.tenantId).not.toBe(b.tenantId);
    expect(a.id).not.toBe(b.id);
  });
});

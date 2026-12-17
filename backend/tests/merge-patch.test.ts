// review:unreviewed

import { eq } from 'drizzle-orm';
import { nanoid } from 'shared/utils/nanoid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { organizationsTable } from '#/modules/organization/organization-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { defaultHeaders } from './fixtures';
import { createSystemAdminUser, createTestSession, maintenanceDb } from './helpers';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './security/helpers';
import { createAppClient } from './test-client';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

/** A `merge-patch+json` update merges per RFC 7396 and refuses a `null` for a field the resource cannot lack. */
describe('Merge patch updates', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  let tenant: TestTenant;

  beforeAll(async () => {
    tenant = await createTestTenant(call, 'merge-patch');
  });

  afterAll(async () => await clearSecurityTestData());

  /** Sends a raw request: the SDK types refuse a `null` that the server must also refuse. */
  const patchAt = async (path: string, cookie: string, body: object) => {
    const headers = { ...defaultHeaders, 'Content-Type': 'application/merge-patch+json', Cookie: cookie };
    return (await baseApp.request(path, { method: 'PATCH', headers, body: JSON.stringify(body) })).status;
  };

  it("merges an organization's tool arrangement slot by slot and key by key", async () => {
    const patch = (toolsConfig: object | null) =>
      patchAt(`/tenants/${tenant.tenantId}/organizations/${tenant.organization.id}`, tenant.sessionCookie, { toolsConfig });
    const stored = async () => {
      const [row] = await maintenanceDb
        .select({ toolsConfig: organizationsTable.toolsConfig })
        .from(organizationsTable)
        .where(eq(organizationsTable.id, tenant.organization.id));
      return row.toolsConfig;
    };

    expect(await patch({ 'organization.tabs': { order: ['a', 'b'], hidden: ['b'] }, 'organization.settings': { order: ['c'] } })).toBe(200);
    expect(await patch({ 'organization.tabs': { order: ['b', 'a'] } })).toBe(200);
    expect(await stored()).toEqual({ 'organization.tabs': { order: ['b', 'a'], hidden: ['b'] }, 'organization.settings': { order: ['c'] } });

    expect(await patch({ 'organization.tabs': { hidden: null }, 'organization.settings': null })).toBe(200);
    expect(await stored()).toEqual({ 'organization.tabs': { order: ['b', 'a'] } });

    expect(await patch(null)).toBe(400);
    expect(await stored()).toEqual({ 'organization.tabs': { order: ['b', 'a'] } });
  });

  it("merges a tenant's restrictions member by member, and null gives a member its default again", async () => {
    const admin = await createSystemAdminUser(`merge-patch-${nanoid(8)}@security-test.com`);
    const cookie = await createTestSession(admin);
    const patch = (restrictions: object) => patchAt(`/tenants/${tenant.tenantId}`, cookie, { restrictions });
    const stored = async () => {
      const [row] = await maintenanceDb
        .select({ restrictions: tenantsTable.restrictions })
        .from(tenantsTable)
        .where(eq(tenantsTable.id, tenant.tenantId));
      return row.restrictions;
    };

    expect(await patch({ quotas: { apiKey: 7 }, rateLimits: { invitationEmailsPerDay: 3 } })).toBe(200);
    expect(await patch({ quotas: { user: 9 } })).toBe(200);
    expect(await stored()).toEqual({ quotas: { apiKey: 7, user: 9 }, rateLimits: { invitationEmailsPerDay: 3 } });

    expect(await patch({ quotas: { apiKey: null } })).toBe(200);
    expect(await stored()).toEqual({ quotas: { user: 9 }, rateLimits: { invitationEmailsPerDay: 3 } });
  });
});

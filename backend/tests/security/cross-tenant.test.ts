// review:unreviewed

import { eq } from 'drizzle-orm';
import { batchCreateAttachments, deleteOrganization, getOrganization, listAttachments, presignAttachmentUrls, updateOrganization } from 'sdk';
import type { TestEntityHierarchyPlan } from 'shared/testing/test-entity-hierarchy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { defaultHeaders } from '../fixtures';
import { expectRejection } from '../helpers';
import { attachmentBody, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

// `tenantGuard` must reject an authenticated user on another tenant's path.
describe('Cross-tenant API isolation', async () => {
  const call = await createAppClient();
  let tenantA: TestTenant;
  let tenantB: TestTenant;
  let homeA: TestEntityHierarchyPlan;
  let homeB: TestEntityHierarchyPlan;

  beforeAll(async () => {
    tenantA = await createTestTenant('tenant-a');
    tenantB = await createTestTenant('tenant-b');
    homeA = await seedAttachmentHome({ id: tenantA.organization.id }, tenantA.user.id);
    homeB = await seedAttachmentHome({ id: tenantB.organization.id }, tenantB.user.id);
  });

  afterAll(async () => {
    await clearSecurityTestData();
  });

  describe('User A cannot access Tenant B resources', () => {
    it("must not list Tenant B's attachments via User A's session", async () => {
      const { error, response } = await call(listAttachments, {
        path: { organizationId: tenantB.organization.id },
        headers: { ...defaultHeaders, Cookie: tenantA.sessionCookie },
      });
      await expectRejection({ response, error }, 403, 'forbidden');
    });

    it("must not read Tenant B's organization via User A's session", async () => {
      const { error, response } = await call(getOrganization, {
        path: { organizationId: tenantB.organization.id },
        headers: { ...defaultHeaders, Cookie: tenantA.sessionCookie },
      });
      await expectRejection({ response, error }, 403, 'forbidden');
    });
  });

  describe('User B cannot access Tenant A resources', () => {
    it("must not list Tenant A's attachments via User B's session", async () => {
      const { error, response } = await call(listAttachments, {
        path: { organizationId: tenantA.organization.id },
        headers: { ...defaultHeaders, Cookie: tenantB.sessionCookie },
      });
      await expectRejection({ response, error }, 403, 'forbidden');
    });

    it("must not read Tenant A's organization via User B's session", async () => {
      const { error, response } = await call(getOrganization, {
        path: { organizationId: tenantA.organization.id },
        headers: { ...defaultHeaders, Cookie: tenantB.sessionCookie },
      });
      await expectRejection({ response, error }, 403, 'forbidden');
    });
  });

  describe('Cross-tenant write denial', () => {
    it("must not create an attachment in Tenant B via User A's session", async () => {
      const { error, response } = await call(batchCreateAttachments, {
        path: { organizationId: tenantB.organization.id },
        body: [attachmentBody('00000000-0000-4000-a000-000000000001', homeB)],
        headers: { ...defaultHeaders, Cookie: tenantA.sessionCookie },
      });
      await expectRejection({ response, error }, 403, 'forbidden');
    });

    it("must not rename Tenant B's organization via User A's session", async () => {
      const { error, response } = await call(updateOrganization, {
        path: { organizationId: tenantB.organization.id },
        body: { name: 'Hijacked by A' },
        headers: { ...defaultHeaders, Cookie: tenantA.sessionCookie },
      });
      await expectRejection({ response, error }, 403, 'forbidden');
    });

    it("must not delete Tenant B's organization via User A's session", async () => {
      const { error, response } = await call(deleteOrganization, {
        path: { organizationId: tenantB.organization.id },
        headers: { ...defaultHeaders, Cookie: tenantA.sessionCookie },
      });
      await expectRejection({ response, error }, 403, 'forbidden');
      // A delete marks the tenant deleted and keeps the row: the tenant must still be active.
      const [tenantRow] = await db.select({ status: tenantsTable.status }).from(tenantsTable).where(eq(tenantsTable.id, tenantB.organization.id));
      expect(tenantRow.status).toBe('active');
    });

    it("must not create an attachment in Tenant A via User B's session", async () => {
      const { error, response } = await call(batchCreateAttachments, {
        path: { organizationId: tenantA.organization.id },
        body: [attachmentBody('00000000-0000-4000-a000-000000000002', homeA)],
        headers: { ...defaultHeaders, Cookie: tenantB.sessionCookie },
      });
      await expectRejection({ response, error }, 403, 'forbidden');
    });

    it("must not rename Tenant A's organization via User B's session", async () => {
      const { error, response } = await call(updateOrganization, {
        path: { organizationId: tenantA.organization.id },
        body: { name: 'Hijacked by B' },
        headers: { ...defaultHeaders, Cookie: tenantB.sessionCookie },
      });
      await expectRejection({ response, error }, 403, 'forbidden');
    });
  });

  // Tenant A's attachment is never signed for Tenant B; read-sweep.test.ts checks every list and id route.

  describe("Cross-tenant signing of Tenant A's attachment", () => {
    const presignAttachmentId = '00000000-0000-4000-a000-0000000000a1';
    let storedKey: string;

    beforeAll(async () => {
      storedKey = `${tenantA.organization.id}/${tenantA.user.id}/${presignAttachmentId}.pdf`;
      const body = attachmentBody(presignAttachmentId, homeA, { keys: { original: storedKey } });
      const { response } = await call(batchCreateAttachments, {
        path: { organizationId: tenantA.organization.id },
        body: [body],
        headers: { ...defaultHeaders, Cookie: tenantA.sessionCookie },
      });
      expect(response.status).toBe(201);
    });

    it("signs Tenant A's attachment for User A (positive control)", async () => {
      const signed = await call(presignAttachmentUrls, {
        path: { organizationId: tenantA.organization.id },
        body: { items: [{ attachmentId: presignAttachmentId, variant: 'original' }] },
        headers: { ...defaultHeaders, Cookie: tenantA.sessionCookie },
      });
      expect(signed.response.status).toBe(200);
      const result = dataOf(signed);
      expect(result.rejectedIds).toEqual([]);
      expect(result.results).toHaveLength(1);
      expect(result.results[0]?.url).toContain(storedKey);
    });

    it("must not sign Tenant A's attachment via User B's session on Tenant A's path", async () => {
      const { error, response } = await call(presignAttachmentUrls, {
        path: { organizationId: tenantA.organization.id },
        body: { items: [{ attachmentId: presignAttachmentId, variant: 'original' }] },
        headers: { ...defaultHeaders, Cookie: tenantB.sessionCookie },
      });
      await expectRejection({ response, error }, 403, 'forbidden');
    });

    it("must not sign Tenant A's attachment via its id on User B's own tenant path", async () => {
      const signed = await call(presignAttachmentUrls, {
        path: { organizationId: tenantB.organization.id },
        body: { items: [{ attachmentId: presignAttachmentId, variant: 'original' }] },
        headers: { ...defaultHeaders, Cookie: tenantB.sessionCookie },
      });
      // A foreign id gets the same response as a nonexistent one: no oracle.
      expect(signed.response.status).toBe(200);
      const result = dataOf(signed);
      expect(result.results).toEqual([]);
      expect(result.rejectedIds).toEqual([presignAttachmentId]);
    });
  });
});

// review:unreviewed

import { eq } from 'drizzle-orm';
import { markNotificationsRead } from 'sdk';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notificationsTable } from '#/modules/notification/notification-db';
import { defaultHeaders } from './fixtures';
import { maintenanceDb } from './helpers';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './security/helpers';
import { createAppClient } from './test-client';

/** Shipped bug: an empty `ids` marked every unread notification read. */
describe('Marking notifications read', async () => {
  const call = await createAppClient();
  let tenant: TestTenant;
  let notificationId: string;

  beforeAll(async () => {
    tenant = await createTestTenant(call, 'notification-mark-read');
    const subjectId = generateId();
    const [row] = await maintenanceDb
      .insert(notificationsTable)
      .values({
        userId: tenant.user.id,
        actorId: tenant.user.id,
        kind: 'mention',
        productType: 'attachment',
        subjectId,
        threadId: subjectId,
        channelId: tenant.organization.id,
        channelType: 'organization',
        organizationId: tenant.organization.id,
        tenantId: tenant.tenantId,
        activityId: `act:${generateId()}`,
      })
      .returning({ id: notificationsTable.id });
    notificationId = row.id;
  });

  afterAll(async () => {
    await maintenanceDb.delete(notificationsTable).where(eq(notificationsTable.userId, tenant.user.id));
    await clearSecurityTestData();
  });

  it('leaves every unread notification unread for an empty ids list', async () => {
    const { response } = await call(markNotificationsRead, { body: { ids: [] }, headers: { ...defaultHeaders, Cookie: tenant.sessionCookie } });
    expect(response.status).toBe(200);
    const [row] = await maintenanceDb
      .select({ readAt: notificationsTable.readAt })
      .from(notificationsTable)
      .where(eq(notificationsTable.id, notificationId));
    expect(row.readAt).toBeNull();
  });
});

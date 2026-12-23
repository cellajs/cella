// review:unreviewed

import { batchCreateOrganizations, listSubmissions, listTenants } from 'sdk';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activityBus } from '#/lib/activity-bus';
import { defaultHeaders, signUpUser } from '../fixtures';
import { createTestSession, createTestUser, emailsTo, endRateLimitWindows } from '../helpers';
import { createAppClient, dataOf } from '../test-client';
import { clearDatabase } from '../test-utils';

// Other files in the worker reject non-admins too, and each rejection counts toward the hourly ceiling.
beforeEach(async () => {
  await endRateLimitWindows('securityInboxEmailUser');
  await endRateLimitWindows('securityInboxEmailType');
});

afterEach(async () => {
  await clearDatabase();
});

const isoTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const inboxEmails = () => emailsTo(appConfig.securityEmail).map(({ statics, recipient }) => ({ ...statics, lng: recipient.lng }));

describe('security inbox emails', async () => {
  const call = await createAppClient();

  it('reports a rejected system admin route; the time comes with the request details', async () => {
    const user = await createTestUser(signUpUser.email);
    const { response } = await call(listSubmissions, { headers: { ...defaultHeaders, Cookie: await createTestSession(user) } });

    expect(response.status).toBe(403);
    expect(inboxEmails()).toEqual([
      {
        name: 'Security',
        type: 'sysadmin-fail',
        lng: appConfig.defaultLanguageCode,
        details: { ip: expect.any(String), route: '/submissions' },
      },
    ]);
  });

  it("must email the security inbox at most once per hour for one user's rejected system-route calls", async () => {
    const user = await createTestUser(signUpUser.email);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };

    const rejections = [await call(listSubmissions, { headers }), await call(listTenants, { headers }), await call(listSubmissions, { headers })];

    expect(rejections.map(({ response }) => response.status)).toEqual([403, 403, 403]);
    expect(inboxEmails()).toHaveLength(1);
  });

  it('must not email the security inbox past its hourly ceiling, however many accounts are rejected', async () => {
    for (let index = 0; index <= 20; index++) {
      const user = await createTestUser(`ceiling-${index}@example.com`);
      const { response } = await call(listSubmissions, { headers: { ...defaultHeaders, Cookie: await createTestSession(user) } });
      expect(response.status).toBe(403);
    }

    expect(inboxEmails()).toHaveLength(20);
  });

  it('reports a new tenant', async () => {
    const user = await createTestUser(signUpUser.email);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };
    const organization = { id: `temp-${generateId()}`, name: 'Reported', slug: 'reported' };
    const [{ id: organizationId }] = dataOf(await call(batchCreateOrganizations, { body: [organization], headers })).results;

    expect(inboxEmails()).toEqual([
      {
        name: 'Security',
        type: 'tenant-created',
        lng: appConfig.defaultLanguageCode,
        details: { organizationId, userEmail: user.email },
      },
    ]);
  });

  it('reports a system role change with its ISO time, which the email formats for the reader', async () => {
    await import('#/modules/system/system-listeners');
    const user = await createTestUser(signUpUser.email);

    activityBus.emit({
      id: generateId(),
      type: 'system_role.created',
      action: 'create',
      resourceType: 'system_role',
      entityType: null,
      rowData: { userId: user.id, role: 'admin' },
    } as never);

    await vi.waitFor(() =>
      expect(inboxEmails()).toEqual([
        {
          name: 'Security',
          type: 'system-role-granted',
          lng: appConfig.defaultLanguageCode,
          details: { role: 'admin', userEmail: user.email, timestamp: expect.stringMatching(isoTime) },
        },
      ]),
    );
  });
});

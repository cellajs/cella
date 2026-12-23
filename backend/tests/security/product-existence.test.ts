// review:unreviewed

import { batchCreateAttachments } from 'sdk';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import { createTestOrganization, expectRejection } from '../helpers';
import { attachmentBody, joinAttachmentHome, seedAttachmentHome } from '../hierarchy-helpers';
import { bearerHeaders, serviceAccountWithKey } from '../oauth-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createFactorOrgUser } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

/** A 403 rejects an action on a readable product; an unreadable product gets the response of a missing one (read-sweep.test.ts). */
describe('Product existence (getValidProduct)', async () => {
  assumeMemberAttachmentPolicy({ read: 1, update: 'own', delete: 'own' });
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  let organization: { id: string };
  let admin: { id: string; sessionCookie: string };
  let member: { id: string; sessionCookie: string };
  /** An API key that may read attachments only. */
  let readOnlyKey: string;
  const attachmentId = generateId();

  const attachmentUrl = (id: string) => `/organizations/${organization.id}/attachments/${id}`;

  const read = async (id: string, headers: Record<string, string>) => {
    const response = await baseApp.request(attachmentUrl(id), { headers });
    return { status: response.status, body: await response.json() };
  };

  const rename = async (id: string, headers: Record<string, string>) => {
    const stx = mockStxFor('name');
    const response = await baseApp.request(attachmentUrl(id), { method: 'PATCH', headers, body: JSON.stringify({ ops: { name: 'Renamed' }, stx }) });
    return { status: response.status, body: await response.json() };
  };

  const issueKey = async (scopes: ('organization:read' | 'attachment:read')[]) =>
    (await serviceAccountWithKey(organization, admin.sessionCookie, { scopes })).clientSecret;

  beforeAll(async () => {
    organization = await createTestOrganization();
    admin = await createFactorOrgUser(organization.id, 'existence-admin', adminRole);
    member = await createFactorOrgUser(organization.id, 'existence-member', memberRole);
    readOnlyKey = await issueKey(['attachment:read']);

    const home = await seedAttachmentHome(organization, admin.id);
    await joinAttachmentHome(organization, home, member.id);
    const { response } = await call(batchCreateAttachments, {
      path: { organizationId: organization.id },
      body: [attachmentBody(attachmentId, home)],
      headers: { ...defaultHeaders, Cookie: admin.sessionCookie },
    });
    expect(response.status).toBe(201);
  });

  afterAll(async () => await clearSecurityTestData());

  it('returns 403 for an action denied on a readable product (positive control)', async () => {
    // A member reads every attachment of the organization but updates only their own.
    expect((await read(attachmentId, { ...defaultHeaders, Cookie: member.sessionCookie })).status).toBe(200);
    const byMember = await rename(attachmentId, { ...defaultHeaders, Cookie: member.sessionCookie });
    await expectRejection(byMember, 403, 'forbidden');

    expect((await read(attachmentId, bearerHeaders(readOnlyKey))).status).toBe(200);
    const byReadOnlyKey = await rename(attachmentId, bearerHeaders(readOnlyKey));
    await expectRejection(byReadOnlyKey, 403, 'forbidden');
  });
});

import { getOrganization, linkAttachmentKeys } from 'sdk';
import { generateId } from 'shared/utils/entity-id';
import { afterEach, describe, expect, it } from 'vitest';
import { adminRole, defaultHeaders } from '../fixtures';
import { createTestOrganization } from '../helpers';
import { bearerHeaders, type KeyScopes, serviceAccountWithKey } from '../oauth-helpers';
import { createAppClient } from '../test-client';
import { clearSecurityTestData, createFactorOrgUser } from './helpers';

afterEach(async () => await clearSecurityTestData());

describe('Route scopes', async () => {
  const call = await createAppClient();

  /** An organization, its admin, and keys of an admin service account there, one per scope list. */
  const keysIn = async (...scopeLists: KeyScopes[]) => {
    const organization = await createTestOrganization();
    const admin = await createFactorOrgUser(call, organization.tenantId, organization.id, `route-scopes-admin-${generateId()}`, adminRole);
    const keys = await Promise.all(scopeLists.map((scopes) => serviceAccountWithKey(organization, admin.sessionCookie, { scopes })));
    return { organization, admin, headers: keys.map(({ clientSecret }) => bearerHeaders(clientSecret)) };
  };

  it('must not store an attachment’s keys via a key that only reads attachments', async () => {
    const { organization, headers } = await keysIn(['attachment:read'], ['attachment:write']);
    const path = { tenantId: organization.tenantId, organizationId: organization.id, attachmentId: generateId() };
    const link = (keyHeaders: Record<string, string>) => call(linkAttachmentKeys, { path, body: { keys: { original: 'x' } }, headers: keyHeaders });

    const read = await link(headers[0]);
    expect({ status: read.response.status, error: read.error }).toMatchObject({
      status: 403,
      error: { type: 'forbidden', reason: 'insufficient_scope' },
    });
    // Positive control: a write key passes the route's scope and meets the missing row.
    expect((await link(headers[1])).response.status).toBe(404);
  });

  it('must not serve a scoped key the counts of members or of types its scopes leave out', async () => {
    const { organization, admin, headers } = await keysIn(['organization:read'], ['organization:read', 'attachment:read']);
    const path = { tenantId: organization.tenantId, organizationId: organization.id };
    const query = { include: 'counts' };

    const scoped = await call(getOrganization, { path, query, headers: headers[0] });
    expect(scoped.response.status).toBe(200);
    expect(scoped.data).not.toHaveProperty('included.counts.membership');
    expect(scoped.data).toHaveProperty('included.counts.entities', {});
    expect(scoped.data).toHaveProperty('included.counts.activity', {});
    // Positive controls: an attachment scope adds the attachments' count, and a session reads the members too.
    const withAttachments = await call(getOrganization, { path, query, headers: headers[1] });
    expect(withAttachments.data).toHaveProperty('included.counts.entities.attachment');
    expect(withAttachments.data).not.toHaveProperty('included.counts.membership');
    const session = await call(getOrganization, { path, query, headers: { ...defaultHeaders, Cookie: admin.sessionCookie } });
    expect(session.data).toHaveProperty('included.counts.membership');
  });
});

// review:unreviewed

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

  /** An organization, its admin, and one key per scope list, each on an admin service account of its own. */
  const keysIn = async (...scopeLists: KeyScopes[]) => {
    const organization = await createTestOrganization();
    const admin = await createFactorOrgUser(organization.id, `route-scopes-admin-${generateId()}`, adminRole);
    const keys = await Promise.all(scopeLists.map((scopes) => serviceAccountWithKey(organization, admin.sessionCookie, { scopes })));
    return { organization, admin, headers: keys.map(({ clientSecret }) => bearerHeaders(clientSecret)) };
  };

  // The rejection half is in route-guards.test.ts, for every route a key's scopes leave out.
  it('passes a key whose scope covers the route, which then meets the missing row (positive control)', async () => {
    const { organization, headers } = await keysIn(['attachment:write']);
    const path = { organizationId: organization.id, attachmentId: generateId() };
    const { response } = await call(linkAttachmentKeys, { path, body: { keys: { original: 'x' }, convertedContentType: null }, headers: headers[0] });
    expect(response.status).toBe(404);
  });

  it('must not serve a scoped key the counts of members or of types its scopes leave out', async () => {
    const { organization, admin, headers } = await keysIn(['organization:read'], ['organization:read', 'attachment:read']);
    const path = { organizationId: organization.id };
    const query = { include: ['counts' as const] };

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

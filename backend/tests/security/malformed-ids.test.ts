// review:unreviewed

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminRole, defaultHeaders } from '../fixtures';
import { createSystemAdminUser, createTestOrganization, createTestSession, expectRefusal } from '../helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

// Postgres refuses a NUL character in any text value with SQLSTATE 22021.
const nul = encodeURIComponent('x\u0000y');

// Not a UUID: a word, a 6-character id, a quote, an id longer than any id, a NUL character.
const malformedIds = ['not-a-uuid', 'acme', 'test01', encodeURIComponent("o'rg"), 'x'.repeat(300), nul];

const sqlLeak = /select|invalid input syntax|invalid byte sequence|from "/;

/** An id Postgres cannot read as its column type answers 4xx, never a server error carrying the failed SQL. */
describe('Malformed ids in a path', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  let member: { sessionCookie: string };
  let organization: { id: string };

  const get = async (path: string, cookie = member.sessionCookie) => {
    const response = await baseApp.request(path, { headers: { ...defaultHeaders, Cookie: cookie } });
    return { status: response.status, text: await response.text() };
  };

  beforeAll(async () => {
    organization = await createTestOrganization();
    member = await createOrgUser(call, organization.id, 'malformed-id-member', adminRole);
  });

  afterAll(async () => await clearSecurityTestData());

  // The uuid id column cannot match such an id: the tenant guard returns its uniform 403 before any query.
  it('must not reveal the failed query via a malformed organization id', async () => {
    for (const id of malformedIds) {
      const { status, text } = await get(`/organizations/${id}/attachments`);
      await expectRefusal({ status, body: JSON.parse(text) }, 403, 'forbidden', id);
      expect(text.toLowerCase(), id).not.toMatch(sqlLeak);
    }
  });

  it('must not reveal the failed query via a malformed tenant id of a system admin route', async () => {
    const sysAdmin = await createSystemAdminUser('malformed-id-sysadmin@security-test.com');
    const cookie = await createTestSession(sysAdmin);
    for (const id of malformedIds) {
      const response = await baseApp.request(`/tenants/${id}`, {
        method: 'PATCH',
        headers: { ...defaultHeaders, Cookie: cookie },
        body: JSON.stringify({}),
      });
      const text = await response.text();
      expect(response.status, id).toBe(400);
      expect(text.toLowerCase(), id).not.toMatch(sqlLeak);
    }
  });

  it('must not reveal the failed query via a malformed entity id', async () => {
    for (const id of ['not-a-uuid', nul]) {
      const { status, text } = await get(`/organizations/${organization.id}/attachments/${id}`);
      expect(status, id).toBe(400);
      expect(text.toLowerCase(), id).not.toMatch(sqlLeak);
    }
  });

  it('must not answer a server error for a NUL character in a slug filter', async () => {
    const { status, text } = await get(`/organizations?slug=${nul}`);
    expect(status).toBe(400);
    expect(text.toLowerCase()).not.toMatch(sqlLeak);
  });

  it('must not answer a server error for a NUL character in an id of a delete batch or in a written value', async () => {
    const send = (method: string, path: string, body: unknown) =>
      baseApp.request(`/organizations/${organization.id}${path}`, {
        method,
        headers: { ...defaultHeaders, Cookie: member.sessionCookie },
        body: JSON.stringify(body),
      });

    const batch = await send('POST', '/attachments:batch-delete', { ids: ['x\u0000y'] });
    expect(batch.status).toBe(400);

    const written = await send('PATCH', '', { name: 'Named\u0000' });
    expect(written.status).toBe(400);
  });

  // A slug can exceed an id's length, up to its column's; the list's slug filter takes the whole slug.
  it('finds an organization by a slug longer than an id', async () => {
    const slug = `long-slug-${'x'.repeat(50)}`;
    const named = await createTestOrganization({ slug });
    const reader = await createOrgUser(call, named.id, 'long-slug-reader', adminRole);
    const response = await baseApp.request(`/organizations?slug=${slug}`, {
      headers: { ...defaultHeaders, Cookie: reader.sessionCookie },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ results: [{ id: named.id, slug }] });
  });

  it('answers a well-formed id that names nothing with 404 (positive control)', async () => {
    const { status } = await get(`/organizations/${organization.id}/attachments/00000000-0000-4000-8000-000000000000`);
    expect(status).toBe(404);
  });
});

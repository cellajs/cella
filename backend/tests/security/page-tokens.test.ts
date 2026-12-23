// review:unreviewed

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { memberRole } from '../fixtures';
import {
  createSystemAdminUser,
  createTestOrganization,
  createTestSession,
  createTestUser,
  expectRejection,
  insertOrgMembership,
  rawJsonRequest,
} from '../helpers';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

interface Page {
  results: { id: string }[];
  nextPageToken?: string;
  totalSize: number;
}

/**
 * An altered or forged page token, or one sent to another list or with other params, gets a 400 (AEP-158).
 * Only `maxPageSize`, `skip` and `include` may change between pages.
 */
describe('Page tokens', async () => {
  let cookie: string;
  const read = async (path: string, query: Record<string, string>) => {
    const { status, body } = await rawJsonRequest(`${path}?${new URLSearchParams(query)}`, cookie);
    return { status, body: body as Page, response: { status, body } };
  };

  beforeAll(async () => {
    await clearSecurityTestData();
    const admin = await createSystemAdminUser('page-token-admin@example.com');
    for (const name of ['one', 'two', 'three', 'four']) await createTestUser(`page-token-${name}@example.com`);
    // The admin lists only the organizations it is a member of.
    for (let count = 0; count < 2; count++)
      await insertOrgMembership(admin.id, await createTestOrganization(), { role: memberRole, displayOrder: count });
    cookie = await createTestSession(admin);
  });

  afterAll(async () => await clearSecurityTestData());

  const firstPage = async () => {
    const first = await read('/users', { maxPageSize: '2', orderBy: 'email asc' });
    expect(first.status).toBe(200);
    expect(first.body.nextPageToken).toEqual(expect.any(String));
    return { first: first.body, token: first.body.nextPageToken ?? '' };
  };

  it('continues after the last result, and ends with no token', async () => {
    const { first, token } = await firstPage();
    const rest = await read('/users', { pageToken: token, maxPageSize: '10', orderBy: 'email asc' });

    expect(rest.status).toBe(200);
    expect(rest.body.nextPageToken).toBeUndefined();
    expect([...first.results, ...rest.body.results].map(({ id }) => id)).toHaveLength(first.totalSize);
    expect(new Set([...first.results, ...rest.body.results].map(({ id }) => id)).size).toBe(first.totalSize);
  });

  it('holds no position a client can read', async () => {
    const { first, token } = await firstPage();
    // The token seals the next offset and the ids of the page's last rows; neither shows as text, decoded or in hex.
    const parts = token.split(/[^\w-]+/).filter(Boolean);
    const readings = [
      token,
      ...parts.flatMap((part) => (['utf8', 'hex'] as const).map((encoding) => Buffer.from(part, 'base64url').toString(encoding))),
    ];
    const idForms = first.results.flatMap(({ id }) => {
      const bytes = Buffer.from(id.replaceAll('-', ''), 'hex');
      return [id, id.replaceAll('-', ''), bytes.toString('base64'), bytes.toString('base64url')];
    });
    for (const reading of readings) {
      expect(reading).not.toMatch(/offset|anchors/);
      for (const form of idForms) expect(reading).not.toContain(form);
    }
  });

  it('must not open when altered', async () => {
    const { token } = await firstPage();
    const parts = token.split(':');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    ciphertext[0] ^= 1;
    const altered = [...parts.slice(0, 2), ciphertext.toString('base64url'), ...parts.slice(3)].join(':');

    await expectRejection((await read('/users', { pageToken: altered, orderBy: 'email asc' })).response, 400, 'invalid_page_token');
  });

  it.each([
    ['a token the client wrote', `v1:${Buffer.from('{"offset":0}').toString('base64url')}`],
    ['a token of another format', Buffer.from('{"offset":0}').toString('base64url')],
  ])('must not accept %s', async (_, pageToken) => {
    await expectRejection((await read('/users', { pageToken, orderBy: 'email asc' })).response, 400, 'invalid_page_token');
  });

  it.each([
    ['another order', { orderBy: 'email desc' }],
    ['the default order', {}],
    ['a search', { orderBy: 'email asc', q: 'page-token' }],
    ['a filter', { orderBy: 'email asc', role: 'admin' }],
  ])('must not open with %s', async (_, query: Record<string, string>) => {
    const { token } = await firstPage();
    await expectRejection((await read('/users', { ...query, pageToken: token })).response, 400, 'invalid_page_token');
  });

  it.each(['/submissions', '/tenants'])('must not open on another list, %s', async (path) => {
    const { token } = await firstPage();
    await expectRejection((await read(path, { orderBy: 'createdAt desc', pageToken: token })).response, 400, 'invalid_page_token');
  });

  it('opens with another page size and a skip, which may change between pages', async () => {
    const { first, token } = await firstPage();
    const page = await read('/users', { pageToken: token, maxPageSize: '1', skip: '1', orderBy: 'email asc' });

    expect(page.status).toBe(200);
    expect(page.body.results).toHaveLength(1);
    expect(first.results.map(({ id }) => id)).not.toContain(page.body.results[0]?.id);
  });

  // A grid and a table of one list share their pages and ask for different fields.
  it('opens with another include', async () => {
    const first = await read('/organizations', { maxPageSize: '1', include: 'counts,members' });
    expect(first.body.nextPageToken).toEqual(expect.any(String));

    const next = await read('/organizations', { pageToken: first.body.nextPageToken ?? '', maxPageSize: '1', include: 'counts' });
    expect(next.status).toBe(200);
    expect(next.body.results[0]?.id).not.toBe(first.body.results[0]?.id);
  });
});

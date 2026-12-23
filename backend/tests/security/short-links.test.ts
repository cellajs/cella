// review:unreviewed

import { randomInt } from 'node:crypto';
import { eq, getTableName, sql } from 'drizzle-orm';
import { type ApiError, locateLink, shareAttachment, unshareAttachment } from 'sdk';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { getEntityTable } from '#/tables';
import { getIsoDate } from '#/utils/iso-date';
import { defaultHeaders } from '../fixtures';
import { maintenanceDb } from '../helpers';
import { insertAttachmentIn, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

/** A short link answers a visitor its row's unfurl only while the row is shared; every other code answers the page of a code no row holds. */
describe('Short links', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  // An address of its own: the read limiter counts requests per address.
  const headers = { ...defaultHeaders, 'x-forwarded-for': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}` };
  const visitor = (path: string) => baseApp.request(path, { headers });
  const newCode = () => `7${nanoid().slice(0, 13)}`;

  let live: TestTenant;
  let demo: TestTenant;
  let sharedId: string;
  let plainId: string;
  let code: string;
  let label: string;
  let otherLabels: string[];
  const refused: Record<string, string> = {};

  const storedOf = async (id: string) => {
    const [row] = await maintenanceDb
      .select({ number: attachmentsTable.number, linkCode: attachmentsTable.linkCode })
      .from(attachmentsTable)
      .where(eq(attachmentsTable.id, id));
    if (!row) throw new Error(`No attachment ${id}`);
    return row;
  };
  const codeOf = async (id: string) => (await storedOf(id)).linkCode;

  beforeAll(async () => {
    live = await createTestTenant(call, 'share-links-live');
    const home = await seedAttachmentHome({ id: live.organization.id, tenantId: live.tenantId }, live.user.id);
    const insert = async (columns: Record<string, unknown>) => {
      const id = generateId();
      await insertAttachmentIn(home, { id, tenantId: live.tenantId, createdBy: live.user.id, publishedAt: getIsoDate(), ...columns });
      return id;
    };

    sharedId = await insert({ filename: 'plan.pdf', name: 'Plan', contentType: 'application/pdf' });
    const request = (attachmentId: string) => ({
      path: { tenantId: live.tenantId, organizationId: live.organization.id, attachmentId },
      body: {},
      headers: { ...defaultHeaders, Cookie: live.sessionCookie },
    });
    const shared = await call(shareAttachment, request(sharedId));
    const stored = await storedOf(sharedId);
    code = stored.linkCode;
    label = `a${stored.number}`;
    expect(dataOf(shared).link.endsWith(`/+${code}/${label}`)).toBe(true);
    otherLabels = [`a${stored.number + 1}`, `z${stored.number}`];

    plainId = await insert({ filename: 'budget.pdf', name: 'Budget', contentType: 'application/pdf' });
    const unsharedId = await insert({ filename: 'notes.pdf', name: 'Notes', contentType: 'application/pdf' });
    expect((await call(shareAttachment, request(unsharedId))).response.status).toBe(200);
    expect((await call(unshareAttachment, request(unsharedId))).response.status).toBe(200);

    // A share as the database holds it.
    const insertShared = async (columns: Record<string, unknown> = {}) => codeOf(await insert({ name: 'Shared', shared: true, ...columns }));
    const ended = await insertShared({ shareEndsAt: new Date(Date.now() - 60_000).toISOString() });
    const deleted = await insertShared({ deletedAt: getIsoDate() });
    const draft = await insertShared({ publishedAt: null });

    demo = await createTestTenant(call, 'share-links-demo', 'demo');
    const demoHome = await seedAttachmentHome({ id: demo.organization.id, tenantId: demo.tenantId }, demo.user.id);
    const demoId = generateId();
    await insertAttachmentIn(demoHome, { id: demoId, tenantId: demo.tenantId, createdBy: demo.user.id, publishedAt: getIsoDate(), shared: true });

    Object.assign(refused, {
      'a changed character': `${code.slice(0, -1)}${code.endsWith('0') ? '1' : '0'}`,
      'a row that is not shared': await codeOf(plainId),
      'a row whose share was ended': await codeOf(unsharedId),
      'an ended share': ended,
      'a deleted row': deleted,
      'an unpublished row': draft,
      'a tenant that serves no visitor read': await codeOf(demoId),
      'a shorter code': '4k9qx2m',
    });
  });

  afterAll(async () => await clearSecurityTestData());

  it('opens the shared row, whatever its label says or typed in capitals, on a page that sends no referrer and is not indexed', async () => {
    const labeled = [label, label.toUpperCase(), ...otherLabels].map((tail) => `/links/+${code}/${tail}`);
    for (const path of [`/links/+${code}`, `/links/+${code.toUpperCase()}/${label.toUpperCase()}`, ...labeled]) {
      const response = await visitor(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
      expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      const page = await response.text();
      expect(page).toContain('<title>Plan</title>');
      expect(page).toContain(`/share/${live.tenantId}/attachment#code=${code}`);
      // The unfurl states the link with the row's own label, whatever label the request carried.
      expect(page).toContain(`<meta property="og:url" content="${new URL(appConfig.frontendUrl).origin}/+${code}/${label}" />`);
      expect(page).not.toContain(sharedId);
    }
  });

  it("must not tell a code that opens nothing to a visitor from a code no row holds, with or without a row's label", async () => {
    const never = newCode();
    const response = await visitor(`/links/+${never}`);
    expect(response.status).toBe(200);
    const reference = await response.text();
    expect(reference).toContain(`/link/${never}`);

    for (const [reason, refusedCode] of Object.entries(refused)) {
      for (const path of [`/links/+${refusedCode}`, `/links/+${refusedCode}/${label}`]) {
        const answer = await visitor(path);
        expect(answer.status, reason).toBe(200);
        expect(answer.headers.get('Referrer-Policy'), reason).toBe('no-referrer');
        // The page is built from the code alone: with the code swapped, its bytes are those of a code no row holds.
        expect((await answer.text()).replaceAll(refusedCode, never), reason).toBe(reference);
      }
    }
  });

  it('must not tell a user who may not read a row its code from a code no row holds, shared or not', async () => {
    const linkCode = await codeOf(plainId);
    const unknownCode = newCode();
    const locate = (cookie: string, path: string) => call(locateLink, { path: { code: path }, headers: { ...headers, Cookie: cookie } });

    const member = dataOf(await locate(live.sessionCookie, linkCode));
    expect(member).toMatchObject({ tenantId: live.tenantId, organizationId: live.organization.id, productType: 'attachment', subjectId: plainId });

    const unknown = await locate(demo.sessionCookie, unknownCode);
    expect(unknown.response.status).toBe(404);
    // A request's id, time and path are its own: the rest of the body is the answer about the row.
    const answerOf = ({ instance, timestamp, path, ...answer }: Partial<ApiError> = {}) => answer;
    expect(answerOf(unknown.error)).toMatchObject({ type: 'not_found' });

    // A share opens a row to a visitor's view, never to a user's read of it in the app.
    for (const outsiderCode of [linkCode, code]) {
      const outsider = await locate(demo.sessionCookie, outsiderCode);
      expect(outsider.response.status).toBe(404);
      expect(answerOf(outsider.error)).toEqual(answerOf(unknown.error));
    }
  });

  it("answers no channel's code: no channel table holds one and no channel schema names one", async () => {
    const tables = appConfig.channelEntityTypes.map((type) => getTableName(getEntityTable(type)));
    const { rows } = await maintenanceDb.execute<{ table_name: string }>(
      sql`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'code' AND table_name IN ${tables}`,
    );
    expect(rows).toEqual([]);

    const { components } = baseApp.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 'channel codes', version: '0' } });
    const schemas: Record<string, { $ref?: string; properties?: Record<string, { $ref?: string; enum?: unknown[] }> }> = components?.schemas ?? {};
    const channelSchemas = Object.entries(schemas).filter(([, schema]) =>
      appConfig.channelEntityTypes.some((type) => type === schema.properties?.entityType?.enum?.[0]),
    );
    expect(channelSchemas.length).toBeGreaterThan(0);
    for (const [name, schema] of channelSchemas) expect(schema.properties, name).not.toHaveProperty('code');
  });
});

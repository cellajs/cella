// review:unreviewed

import { randomInt } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { type OpenAttachmentShareResponse, shareAttachment, unshareAttachment } from 'sdk';
import { zPresignAttachmentShareUrlsResponse } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildInsertableProduct } from '#/mocks/product-mock-registry';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import { getIsoDate } from '#/utils/iso-date';
import { defaultHeaders } from '../fixtures';
import { maintenanceDb } from '../helpers';
import { insertAttachmentIn, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** A link code opens its row to a visitor only while the row is shared, and signs that row's files alone. */
describe('Share visitor read', async () => {
  const call = await createAppClient();
  // An address of its own: the limiter of shared reads counts rejections per address.
  const headers = { ...defaultHeaders, 'x-forwarded-for': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}` };
  const newCode = () => `7${nanoid().slice(0, 13)}`;

  let live: TestTenant;
  let other: TestTenant;
  let sharedId: string;
  let siblingId: string;
  let renewedId: string;
  let code: string;
  const ending = { id: '', linkCode: '', shareEndsAt: '' };
  const rejections: Record<string, string> = {};

  const { baseApp } = await import('#/routes');
  const post = (verb: string, body: unknown, cookie?: string) =>
    baseApp.request(`/share/attachments:${verb}`, {
      method: 'POST',
      headers: { ...headers, ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify(body),
    });
  const open = (linkCode: string, cookie?: string) => post('open-share', { linkCode }, cookie);
  const presign = (linkCode: string, ids: string[], entityType = 'attachment') =>
    post('presign-share-urls', { linkCode, entityType, items: ids.map((attachmentId) => ({ attachmentId, variant: 'original' })) });
  const bodyOf = (response: Response) => response.text();
  const shareRow = (attachmentId: string, body: { shareEndsAt?: string } = {}) =>
    call(shareAttachment, {
      path: { organizationId: live.organization.id, attachmentId },
      body,
      headers: { ...defaultHeaders, Cookie: live.sessionCookie },
    });
  const codeOf = async (id: string) => {
    const [row] = await maintenanceDb.select({ linkCode: attachmentsTable.linkCode }).from(attachmentsTable).where(eq(attachmentsTable.id, id));
    if (!row) throw new Error(`No attachment ${id}`);
    return row.linkCode;
  };

  beforeAll(async () => {
    live = await createTestTenant('share-read-live');
    other = await createTestTenant('share-read-other');
    const home = await seedAttachmentHome({ id: live.organization.id }, live.user.id);
    const insert = async (columns: Record<string, unknown> = {}) => {
      const id = generateId();
      const keys = { original: `${live.organization.id}/${live.user.id}/${id}.pdf` };
      const file = { filename: 'plan.pdf', contentType: 'application/pdf', bucketName: appConfig.s3.privateBucketName, keys };
      await insertAttachmentIn(home, { id, createdBy: live.user.id, publishedAt: getIsoDate(), ...file, ...columns });
      return id;
    };

    sharedId = await insert({ name: 'Plan' });
    siblingId = await insert({ name: 'Budget' });
    renewedId = await insert({ name: 'Renewed' });
    expect((await shareRow(sharedId)).response.status).toBe(200);
    code = await codeOf(sharedId);

    // A share as the database holds it; the row's link code is the one it drew.
    const insertShared = async (shareEndsAt: string | null = null, columns: Record<string, unknown> = {}) => {
      const id = await insert({ shared: true, shareEndsAt, ...columns });
      return { id, linkCode: await codeOf(id), shareEndsAt };
    };
    const ended = await insertShared(new Date(Date.now() - 60_000).toISOString());
    Object.assign(ending, await insertShared(new Date(Date.now() + 5 * 60_000).toISOString()));
    const deleted = await insertShared(null, { deletedAt: getIsoDate() });
    const draft = await insertShared(null, { publishedAt: null });

    const demo = await createTestTenant('share-read-demo', 'demo');
    const demoHome = await seedAttachmentHome({ id: demo.organization.id }, demo.user.id);
    const demoId = generateId();
    await insertAttachmentIn(demoHome, { id: demoId, createdBy: demo.user.id, publishedAt: getIsoDate(), shared: true });

    // A bundle draws a link code too, but no visitor route opens one.
    const bundle = buildInsertableProduct('bundle', {
      organizationId: live.organization.id,
      createdBy: live.user.id,
      updatedBy: null,
      deletedBy: null,
    });
    // buildInsertableProduct returns a config-derived Record, so the insert type needs a cast.
    const [{ linkCode: bundleCode }] = await maintenanceDb
      .insert(bundlesTable)
      .values(bundle as typeof bundlesTable.$inferInsert)
      .returning({ linkCode: bundlesTable.linkCode });

    Object.assign(rejections, {
      'a changed character': `${code.slice(0, -1)}${code.endsWith('0') ? '1' : '0'}`,
      'a row that is not shared': await codeOf(siblingId),
      'an ended share': ended.linkCode,
      'a deleted row': deleted.linkCode,
      'an unpublished row': draft.linkCode,
      'a tenant that serves no visitor read': await codeOf(demoId),
      'a code of another type': bundleCode,
      'no code': '',
    });
  });

  afterAll(async () => await clearSecurityTestData());

  it('opens the shared row as its visitor view, with no id but its own, in a response kept out of sight', async () => {
    const opened = await open(code);
    expect(opened.status).toBe(200);
    expect(opened.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(opened.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(opened.headers.get('Cache-Control')).toBe('private, no-store');

    const body = await bodyOf(opened);
    const view = JSON.parse(body) as OpenAttachmentShareResponse;
    expect(view).toMatchObject({ id: sharedId, name: 'Plan', filename: 'plan.pdf', variants: ['original'] });
    expect([...new Set(body.match(uuidPattern))]).toEqual([sharedId]);
    for (const leak of [live.organization.id, code]) expect(body).not.toContain(leak);
  });

  it('must not tell a code that opens nothing from a code that never existed', async () => {
    const reference = await bodyOf(await open(newCode()));
    for (const [reason, linkCode] of Object.entries(rejections)) {
      const rejected = await open(linkCode);
      expect(rejected.status, reason).toBe(404);
      expect(await bodyOf(rejected), reason).toBe(reference);
      const unsigned = await presign(linkCode, [sharedId]);
      expect(unsigned.status, reason).toBe(404);
      expect(await bodyOf(unsigned), reason).toBe(reference);
    }
  });

  it('must not open a shared row identified by its id without its code', async () => {
    const reference = await bodyOf(await open(newCode()));
    expect(await bodyOf(await presign(newCode(), [sharedId]))).toBe(reference);

    // No presign route without a link code exists: a signed-out request to such a path gets a 404.
    for (const path of ['/share/attachments:presign-urls', `/share/organizations/${live.organization.id}/attachments:presign-urls`]) {
      const visitor = await baseApp.request(path, {
        method: 'POST',
        headers,
        body: JSON.stringify({ items: [{ attachmentId: sharedId, variant: 'original' }] }),
      });
      expect(visitor.status, path).toBe(404);
    }
  });

  it("must not sign a file under a type other than the shared row's", async () => {
    const reference = await bodyOf(await open(newCode()));
    for (const entityType of appConfig.productEntityTypes.filter((type) => type !== 'attachment')) {
      const unsigned = await presign(code, [sharedId], entityType);
      expect(unsigned.status, entityType).toBe(404);
      expect(await bodyOf(unsigned), entityType).toBe(reference);
    }
  });

  it("must not sign a file of the share's organization beyond the shared row", async () => {
    const signed = zPresignAttachmentShareUrlsResponse.parse(await (await presign(code, [sharedId, siblingId])).json());
    expect(signed.results.map(({ attachmentId }) => attachmentId)).toEqual([sharedId]);
    expect(signed.rejectedIds).toEqual([siblingId]);
  });

  it("must not sign a file under a share for more than 15 minutes, nor past the share's end", async () => {
    const expiryOf = async (linkCode: string, id: string) => {
      const signed = zPresignAttachmentShareUrlsResponse.parse(await (await presign(linkCode, [id])).json());
      const params = new URL(signed.results[0]?.url ?? '').searchParams;
      const signedAt = (params.get('X-Amz-Date') ?? '').replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z');
      const lifetime = Number(params.get('X-Amz-Expires'));
      return { lifetime, expiresAt: Date.parse(signedAt) + lifetime * 1000 };
    };

    expect((await expiryOf(code, sharedId)).lifetime).toBe(15 * 60);
    const { lifetime, expiresAt } = await expiryOf(ending.linkCode, ending.id);
    expect(lifetime).toBeGreaterThan(0);
    expect(expiresAt).toBeLessThanOrEqual(Date.parse(ending.shareEndsAt));
  });

  it('must not open a row once its share ended, by its end or by an unshare, until it is shared again', async () => {
    const renewedCode = await codeOf(renewedId);
    const reference = await bodyOf(await open(newCode()));
    const closed = async (reason: string) => {
      expect(await bodyOf(await open(renewedCode)), reason).toBe(reference);
      expect(await bodyOf(await presign(renewedCode, [renewedId])), reason).toBe(reference);
    };
    await closed('never shared');

    expect((await shareRow(renewedId, { shareEndsAt: new Date(Date.now() + 60_000).toISOString() })).response.status).toBe(200);
    expect((await open(renewedCode)).status).toBe(200);
    await maintenanceDb
      .update(attachmentsTable)
      .set({ shareEndsAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(attachmentsTable.id, renewedId));
    await closed('end passed');

    // A row keeps one link: the share after an end opens the code the row always had.
    const renewed = await shareRow(renewedId);
    expect(dataOf(renewed).link).toContain(renewedCode);
    expect((await open(renewedCode)).status).toBe(200);

    const unshared = await call(unshareAttachment, {
      path: { organizationId: live.organization.id, attachmentId: renewedId },
      body: {},
      headers: { ...defaultHeaders, Cookie: live.sessionCookie },
    });
    expect(unshared.response.status).toBe(200);
    await closed('unshared');
  });

  it("must not let a session add to a visitor's read", async () => {
    const visitor = await bodyOf(await open(code));
    expect(await bodyOf(await open(code, other.sessionCookie))).toBe(visitor);

    // The organization's admin reads the ended share's row as a member, never through its code.
    const reference = await bodyOf(await open(newCode()));
    expect(await bodyOf(await open(rejections['an ended share'], live.sessionCookie))).toBe(reference);
  });
});

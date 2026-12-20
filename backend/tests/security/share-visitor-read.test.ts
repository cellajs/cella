// review:unreviewed

import { randomInt } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { type OpenAttachmentShareResponse, type PresignAttachmentShareUrlsResponse, shareAttachment, unshareAttachment } from 'sdk';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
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
  // An address of its own: the limiter of shared reads counts refusals per address.
  const headers = { ...defaultHeaders, 'x-forwarded-for': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}` };
  const newCode = () => `7${nanoid().slice(0, 13)}`;

  let live: TestTenant;
  let other: TestTenant;
  let sharedId: string;
  let siblingId: string;
  let renewedId: string;
  let code: string;
  const ending = { id: '', linkCode: '', shareEndsAt: '' };
  const refusals: Record<string, { tenantId: string; linkCode: string }> = {};

  const { baseApp } = await import('#/routes');
  const post = (tenantId: string, verb: string, body: unknown, cookie?: string) =>
    baseApp.request(`/share/tenants/${tenantId}/attachments:${verb}`, {
      method: 'POST',
      headers: { ...headers, ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify(body),
    });
  const open = (tenantId: string, linkCode: string, cookie?: string) => post(tenantId, 'open-share', { linkCode }, cookie);
  const presign = (tenantId: string, linkCode: string, ids: string[], entityType = 'attachment') =>
    post(tenantId, 'presign-share-urls', { linkCode, entityType, items: ids.map((attachmentId) => ({ attachmentId, variant: 'original' })) });
  const bodyOf = (response: Response) => response.text();
  const shareRow = (attachmentId: string, body: { shareEndsAt?: string } = {}) =>
    call(shareAttachment, {
      path: { tenantId: live.tenantId, organizationId: live.organization.id, attachmentId },
      body,
      headers: { ...defaultHeaders, Cookie: live.sessionCookie },
    });
  const codeOf = async (id: string) => {
    const [row] = await maintenanceDb.select({ linkCode: attachmentsTable.linkCode }).from(attachmentsTable).where(eq(attachmentsTable.id, id));
    if (!row) throw new Error(`No attachment ${id}`);
    return row.linkCode;
  };

  beforeAll(async () => {
    live = await createTestTenant(call, 'share-read-live');
    other = await createTestTenant(call, 'share-read-other');
    const home = await seedAttachmentHome({ id: live.organization.id, tenantId: live.tenantId }, live.user.id);
    const insert = async (columns: Record<string, unknown> = {}) => {
      const id = generateId();
      const keys = { original: `${live.organization.id}/${live.user.id}/${id}.pdf` };
      const file = { filename: 'plan.pdf', contentType: 'application/pdf', bucketName: appConfig.s3.privateBucketName, keys };
      await insertAttachmentIn(home, { id, tenantId: live.tenantId, createdBy: live.user.id, publishedAt: getIsoDate(), ...file, ...columns });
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

    const demo = await createTestTenant(call, 'share-read-demo', 'demo');
    const demoHome = await seedAttachmentHome({ id: demo.organization.id, tenantId: demo.tenantId }, demo.user.id);
    const demoId = generateId();
    await insertAttachmentIn(demoHome, { id: demoId, tenantId: demo.tenantId, createdBy: demo.user.id, publishedAt: getIsoDate(), shared: true });

    Object.assign(refusals, {
      'a changed character': { tenantId: live.tenantId, linkCode: `${code.slice(0, -1)}${code.endsWith('0') ? '1' : '0'}` },
      'a row that is not shared': { tenantId: live.tenantId, linkCode: await codeOf(siblingId) },
      'an ended share': { tenantId: live.tenantId, linkCode: ended.linkCode },
      'a deleted row': { tenantId: live.tenantId, linkCode: deleted.linkCode },
      'an unpublished row': { tenantId: live.tenantId, linkCode: draft.linkCode },
      'a tenant that serves no visitor read': { tenantId: demo.tenantId, linkCode: await codeOf(demoId) },
      "a tenant other than the share's": { tenantId: other.tenantId, linkCode: code },
      'no code': { tenantId: live.tenantId, linkCode: '' },
    });
  });

  afterAll(async () => await clearSecurityTestData());

  it('opens the shared row as its visitor view, with no id but its own, in an answer kept out of sight', async () => {
    const opened = await open(live.tenantId, code);
    expect(opened.status).toBe(200);
    expect(opened.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(opened.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(opened.headers.get('Cache-Control')).toBe('private, no-store');

    const body = await bodyOf(opened);
    const view = JSON.parse(body) as OpenAttachmentShareResponse;
    expect(view).toMatchObject({ id: sharedId, name: 'Plan', filename: 'plan.pdf', variants: ['original'] });
    expect([...new Set(body.match(uuidPattern))]).toEqual([sharedId]);
    for (const leak of [live.tenantId, live.organization.id, code]) expect(body).not.toContain(leak);
  });

  it('must not tell a code that opens nothing from a code that never existed', async () => {
    const reference = await bodyOf(await open(live.tenantId, newCode()));
    for (const [reason, { tenantId, linkCode }] of Object.entries(refusals)) {
      const refused = await open(tenantId, linkCode);
      expect(refused.status, reason).toBe(404);
      expect(await bodyOf(refused), reason).toBe(reference);
      const unsigned = await presign(tenantId, linkCode, [sharedId]);
      expect(unsigned.status, reason).toBe(404);
      expect(await bodyOf(unsigned), reason).toBe(reference);
    }
  });

  it('must not open a shared row named by its id without its code', async () => {
    const reference = await bodyOf(await open(live.tenantId, newCode()));
    expect(await bodyOf(await presign(live.tenantId, newCode(), [sharedId]))).toBe(reference);

    // No presign route without a link code exists: a signed-out request to that path answers 404.
    const visitor = await baseApp.request(`/share/tenants/${live.tenantId}/organizations/${live.organization.id}/attachments:presign-urls`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ items: [{ attachmentId: sharedId, variant: 'original' }] }),
    });
    expect(visitor.status).toBe(404);
  });

  it("must not sign a file under a type other than the shared row's", async () => {
    const reference = await bodyOf(await open(live.tenantId, newCode()));
    for (const entityType of appConfig.productEntityTypes.filter((type) => type !== 'attachment')) {
      const unsigned = await presign(live.tenantId, code, [sharedId], entityType);
      expect(unsigned.status, entityType).toBe(404);
      expect(await bodyOf(unsigned), entityType).toBe(reference);
    }
  });

  it("must not sign a file of the share's organization beyond the shared row", async () => {
    const signed = (await (await presign(live.tenantId, code, [sharedId, siblingId])).json()) as PresignAttachmentShareUrlsResponse;
    expect(signed.results.map(({ attachmentId }) => attachmentId)).toEqual([sharedId]);
    expect(signed.refusedIds).toEqual([siblingId]);
  });

  it("must not sign a file under a share for more than 15 minutes, nor past the share's end", async () => {
    const expiryOf = async (linkCode: string, id: string) => {
      const signed = (await (await presign(live.tenantId, linkCode, [id])).json()) as PresignAttachmentShareUrlsResponse;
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
    const reference = await bodyOf(await open(live.tenantId, newCode()));
    const closed = async (reason: string) => {
      expect(await bodyOf(await open(live.tenantId, renewedCode)), reason).toBe(reference);
      expect(await bodyOf(await presign(live.tenantId, renewedCode, [renewedId])), reason).toBe(reference);
    };
    await closed('never shared');

    expect((await shareRow(renewedId, { shareEndsAt: new Date(Date.now() + 60_000).toISOString() })).response.status).toBe(200);
    expect((await open(live.tenantId, renewedCode)).status).toBe(200);
    await maintenanceDb
      .update(attachmentsTable)
      .set({ shareEndsAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(attachmentsTable.id, renewedId));
    await closed('end passed');

    // A row keeps one link: the share after an end opens the code the row always had.
    const renewed = await shareRow(renewedId);
    expect(dataOf(renewed).link).toContain(renewedCode);
    expect((await open(live.tenantId, renewedCode)).status).toBe(200);

    const unshared = await call(unshareAttachment, {
      path: { tenantId: live.tenantId, organizationId: live.organization.id, attachmentId: renewedId },
      body: {},
      headers: { ...defaultHeaders, Cookie: live.sessionCookie },
    });
    expect(unshared.response.status).toBe(200);
    await closed('unshared');
  });

  it("must not let a session add to a visitor's read", async () => {
    const visitor = await bodyOf(await open(live.tenantId, code));
    expect(await bodyOf(await open(live.tenantId, code, other.sessionCookie))).toBe(visitor);

    // The organization's admin reads the ended share's row as a member, never through its code.
    const reference = await bodyOf(await open(live.tenantId, newCode()));
    const { tenantId, linkCode } = refusals['an ended share'];
    expect(await bodyOf(await open(tenantId, linkCode, live.sessionCookie))).toBe(reference);
  });
});

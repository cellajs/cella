// review:unreviewed

import { randomInt } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { SSEStreamingApi } from 'hono/streaming';
import { type OpenAttachmentShareResponse, type PresignAttachmentShareUrlsResponse, shareAttachment } from 'sdk';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { sendChange } from '#/modules/entities/helpers/send-to-stream';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import { mockProductEvent } from '#/modules/entities/stream/tests/product-event';
import { streamSubscriber } from '#/modules/entities/stream/tests/stream-subscriber';
import { mockMembershipBase } from '#/modules/memberships/memberships-mocks';
import { getIsoDate } from '#/utils/iso-date';
import { defaultHeaders } from '../fixtures';
import { maintenanceDb } from '../helpers';
import { insertAttachmentIn, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** A share code opens one row and signs that row's files alone, and no stream frame carries the code. */
describe('Share visitor read', async () => {
  const call = await createAppClient();
  // An address of its own: the link limiter counts refusals per address.
  const headers = { ...defaultHeaders, 'x-forwarded-for': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}` };
  const newCode = () => `7${nanoid().slice(0, 11)}`;

  let live: TestTenant;
  let other: TestTenant;
  let sharedId: string;
  let siblingId: string;
  let renewedId: string;
  let code: string;
  const ending = { id: '', shareCode: '', shareEndsAt: '' };
  const refusals: Record<string, { tenantId: string; shareCode: string }> = {};

  const { baseApp } = await import('#/routes');
  const post = (tenantId: string, verb: string, body: unknown, cookie?: string) =>
    baseApp.request(`/share/tenants/${tenantId}/attachments:${verb}`, {
      method: 'POST',
      headers: { ...headers, ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify(body),
    });
  const open = (tenantId: string, shareCode: string, cookie?: string) => post(tenantId, 'open-share', { shareCode }, cookie);
  const presign = (tenantId: string, shareCode: string, ids: string[], entityType = 'attachment') =>
    post(tenantId, 'presign-share-urls', { shareCode, entityType, items: ids.map((attachmentId) => ({ attachmentId, variant: 'original' })) });
  const bodyOf = (response: Response) => response.text();
  const shareRow = (attachmentId: string, body: { shareEndsAt?: string } = {}) =>
    call(shareAttachment, {
      path: { tenantId: live.tenantId, organizationId: live.organization.id, attachmentId },
      body,
      headers: { ...defaultHeaders, Cookie: live.sessionCookie },
    });
  const codeOf = async (id: string) =>
    (await maintenanceDb.select({ shareCode: attachmentsTable.shareCode }).from(attachmentsTable).where(eq(attachmentsTable.id, id)))[0]?.shareCode;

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
    code = (await codeOf(sharedId)) as string;

    const share = (shareEndsAt: string | null = null) => ({ shareCode: newCode(), shared: true, shareEndsAt });
    const ended = share(new Date(Date.now() - 60_000).toISOString());
    await insert(ended);
    const endsSoon = share(new Date(Date.now() + 5 * 60_000).toISOString());
    Object.assign(ending, { ...endsSoon, id: await insert(endsSoon) });
    const deleted = share();
    await insert({ ...deleted, deletedAt: getIsoDate() });
    const draft = share();
    await insert({ ...draft, publishedAt: null });

    const demo = await createTestTenant(call, 'share-read-demo', 'demo');
    const demoHome = await seedAttachmentHome({ id: demo.organization.id, tenantId: demo.tenantId }, demo.user.id);
    const demoShare = share();
    await insertAttachmentIn(demoHome, {
      id: generateId(),
      tenantId: demo.tenantId,
      createdBy: demo.user.id,
      publishedAt: getIsoDate(),
      ...demoShare,
    });

    Object.assign(refusals, {
      'a changed character': { tenantId: live.tenantId, shareCode: `${code.slice(0, -1)}${code.endsWith('0') ? '1' : '0'}` },
      'an ended share': { tenantId: live.tenantId, shareCode: ended.shareCode },
      'a deleted row': { tenantId: live.tenantId, shareCode: deleted.shareCode },
      'an unpublished row': { tenantId: live.tenantId, shareCode: draft.shareCode },
      'a tenant that serves no visitor read': { tenantId: demo.tenantId, shareCode: demoShare.shareCode },
      "a tenant other than the share's": { tenantId: other.tenantId, shareCode: code },
      'no code': { tenantId: live.tenantId, shareCode: '' },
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

  it('must not tell a share that opens nothing from a code that never existed', async () => {
    const reference = await bodyOf(await open(live.tenantId, newCode()));
    for (const [reason, { tenantId, shareCode }] of Object.entries(refusals)) {
      const refused = await open(tenantId, shareCode);
      expect(refused.status, reason).toBe(404);
      expect(await bodyOf(refused), reason).toBe(reference);
      const unsigned = await presign(tenantId, shareCode, [sharedId]);
      expect(unsigned.status, reason).toBe(404);
      expect(await bodyOf(unsigned), reason).toBe(reference);
    }
  });

  it('must not open a shared row named by its id without its code', async () => {
    const reference = await bodyOf(await open(live.tenantId, newCode()));
    expect(await bodyOf(await presign(live.tenantId, newCode(), [sharedId]))).toBe(reference);

    // No presign route without a share code exists: a signed-out request to that path answers 404.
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
    const expiryOf = async (shareCode: string, id: string) => {
      const signed = (await (await presign(live.tenantId, shareCode, [id])).json()) as PresignAttachmentShareUrlsResponse;
      const params = new URL(signed.results[0]?.url ?? '').searchParams;
      const signedAt = (params.get('X-Amz-Date') ?? '').replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z');
      const lifetime = Number(params.get('X-Amz-Expires'));
      return { lifetime, expiresAt: Date.parse(signedAt) + lifetime * 1000 };
    };

    expect((await expiryOf(code, sharedId)).lifetime).toBe(15 * 60);
    const { lifetime, expiresAt } = await expiryOf(ending.shareCode, ending.id);
    expect(lifetime).toBeGreaterThan(0);
    expect(expiresAt).toBeLessThanOrEqual(Date.parse(ending.shareEndsAt));
  });

  it('must not reopen a share whose end has passed with its old code', async () => {
    expect((await shareRow(renewedId, { shareEndsAt: new Date(Date.now() + 60_000).toISOString() })).response.status).toBe(200);
    const oldCode = await codeOf(renewedId);
    await maintenanceDb
      .update(attachmentsTable)
      .set({ shareEndsAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(attachmentsTable.id, renewedId));

    const renewed = await shareRow(renewedId);
    expect(renewed.response.status).toBe(200);
    const renewedCode = await codeOf(renewedId);
    expect(renewedCode).not.toBe(oldCode);
    expect(dataOf(renewed).link).toContain(renewedCode);
    expect((await open(live.tenantId, renewedCode as string)).status).toBe(200);
    expect(await bodyOf(await open(live.tenantId, oldCode as string))).toBe(await bodyOf(await open(live.tenantId, newCode())));
  });

  it("must not let a session add to a visitor's read", async () => {
    const visitor = await bodyOf(await open(live.tenantId, code));
    expect(await bodyOf(await open(live.tenantId, code, other.sessionCookie))).toBe(visitor);

    // The organization's admin reads the ended share's row as a member, never through its code.
    const reference = await bodyOf(await open(live.tenantId, newCode()));
    const { tenantId, shareCode } = refusals['an ended share'];
    expect(await bodyOf(await open(tenantId, shareCode, live.sessionCookie))).toBe(reference);
  });

  describe('the stream', () => {
    afterEach(() => {
      for (const subscriber of streamSubscriberManager.getByTopic(`org:${live.organization.id}`)) streamSubscriberManager.unregister(subscriber.id);
    });

    it('must not carry the code in a frame of the share write, even from a row image that holds it', async () => {
      const [row] = await maintenanceDb.select().from(attachmentsTable).where(eq(attachmentsTable.id, sharedId));
      expect(row?.shareCode).toBe(code);

      const received: string[] = [];
      // The dispatcher calls only `writeSSE` on the stream.
      const stream = { writeSSE: async ({ data }: { data: string }) => void received.push(data) } as unknown as SSEStreamingApi;
      const membership = mockMembershipBase('share-stream-admin', { channelId: live.organization.id, userId: live.user.id, role: 'admin' });
      streamSubscriberManager.register(streamSubscriber(live.user.id, stream, [membership], live.organization.id));

      // The event CDC builds for the write, with the whole row image, `shareCode` included.
      const event = mockProductEvent({
        ...row,
        type: 'attachment.updated',
        action: 'update',
        entityType: 'attachment',
        resourceType: null,
        tableName: 'attachments',
        rowData: null,
        rows: [
          {
            activityId: generateId(),
            actorId: live.user.id,
            changedFields: ['shareCode', 'shared', 'sharedBy'],
            stx: row?.stx,
            seq: 1,
            rowData: row,
          },
        ],
        trace: null,
      });
      await sendChange(event);

      expect(received.length).toBeGreaterThan(0);
      for (const frame of received) expect(frame).not.toContain(code);
    });
  });
});

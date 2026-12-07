import { randomInt } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { type ShareAttachmentResponse, shareAttachment } from 'sdk';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { getIsoDate } from '#/utils/iso-date';
import { defaultHeaders } from '../fixtures';
import { adminDb } from '../helpers';
import { insertAttachmentIn, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthStrategies: ['passkey'] });

/**
 * A share link answers one 404 page for every link that opens nothing: whoever holds a link learns nothing from changing
 * its label or a character, and nothing tells an ended share, a deleted or unpublished row or a tenant that serves no
 * public read apart from a code that never existed.
 */
describe('Share links', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  // An address of its own: the link limiter counts refusals per address.
  const headers = { ...defaultHeaders, 'x-forwarded-for': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}` };
  const anonymous = (path: string) => baseApp.request(path, { headers });
  const newCode = () => `7${nanoid().slice(0, 11)}`;

  let live: TestTenant;
  let sharedId: string;
  let code: string;
  let label: string;
  const refused: Record<string, string> = {};

  const numberOf = async (id: string) =>
    (await adminDb.select({ number: attachmentsTable.number }).from(attachmentsTable).where(eq(attachmentsTable.id, id)))[0]?.number;

  beforeAll(async () => {
    live = await createTestTenant(call, 'share-links-live');
    const home = await seedAttachmentHome({ id: live.organization.id, tenantId: live.tenantId }, live.user.id);
    const insert = async (columns: Record<string, unknown>) => {
      const id = generateId();
      await insertAttachmentIn(home, { id, tenantId: live.tenantId, createdBy: live.user.id, publishedAt: getIsoDate(), ...columns });
      return id;
    };

    sharedId = await insert({ filename: 'plan.pdf', name: 'Plan', contentType: 'application/pdf' });
    const shared = await call(shareAttachment, {
      path: { tenantId: live.tenantId, organizationId: live.organization.id, attachmentId: sharedId },
      body: {},
      headers: { ...defaultHeaders, Cookie: live.sessionCookie },
    });
    code = (await adminDb.select({ shareCode: attachmentsTable.shareCode }).from(attachmentsTable).where(eq(attachmentsTable.id, sharedId)))[0]
      ?.shareCode as string;
    label = `a${await numberOf(sharedId)}`;
    expect((shared.data as ShareAttachmentResponse).link.endsWith(`/${code}/${label}`)).toBe(true);

    const share = (shareEndsAt: string | null = null) => ({ shareCode: newCode(), shared: true, shareEndsAt });
    const ended = share(new Date(Date.now() - 60_000).toISOString());
    await insert(ended);
    const deleted = share();
    await insert({ ...deleted, deletedAt: getIsoDate() });
    const draft = share();
    await insert({ ...draft, publishedAt: null });

    const demo = await createTestTenant(call, 'share-links-demo', 'demo');
    const demoHome = await seedAttachmentHome({ id: demo.organization.id, tenantId: demo.tenantId }, demo.user.id);
    const demoShare = share();
    await insertAttachmentIn(demoHome, {
      id: generateId(),
      tenantId: demo.tenantId,
      createdBy: demo.user.id,
      publishedAt: getIsoDate(),
      ...demoShare,
    });

    Object.assign(refused, {
      'a changed label': `/links/${code}/a${(await numberOf(sharedId)) + 1}`,
      "another type's letter": `/links/${code}/z${await numberOf(sharedId)}`,
      'a changed character': `/links/${code.slice(0, -1)}${code.endsWith('0') ? '1' : '0'}`,
      'an ended share': `/links/${ended.shareCode}`,
      'a deleted row': `/links/${deleted.shareCode}`,
      'an unpublished row': `/links/${draft.shareCode}`,
      'a tenant that serves no public read': `/links/${demoShare.shareCode}`,
    });
  });

  afterAll(async () => await clearSecurityTestData());

  it('opens the shared row, with or without its label, on a page that sends no referrer and is not indexed', async () => {
    for (const path of [`/links/${code}/${label}`, `/links/${code}`]) {
      const response = await anonymous(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
      expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      const page = await response.text();
      expect(page).toContain('<title>Plan</title>');
      expect(page).toContain(`/share/${live.tenantId}/attachment#code=${code}`);
      expect(page).not.toContain(sharedId);
    }
  });

  it('must not tell a link that opens nothing from a code that never existed', async () => {
    const never = await anonymous(`/links/${newCode()}`);
    expect(never.status).toBe(404);
    const reference = await never.text();

    for (const [reason, path] of Object.entries(refused)) {
      const response = await anonymous(path);
      expect(response.status, reason).toBe(404);
      expect(response.headers.get('Referrer-Policy'), reason).toBe('no-referrer');
      expect(await response.text(), reason).toBe(reference);
    }
  });
});

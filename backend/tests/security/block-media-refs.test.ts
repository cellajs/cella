// review:unreviewed

import { eq } from 'drizzle-orm';
import { updateAttachment, updateOrganization } from 'sdk';
import { appConfig } from 'shared';
import type { TestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { materializeDescriptionOp } from '#/modules/yjs/operations/materialize-description';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { log } from '#/utils/logger';
import { defaultHeaders } from '../fixtures';
import { expectRefusal, maintenanceDb } from '../helpers';
import { cleanupEntityHierarchy, insertAttachmentIn, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

const imageBlock = (url: string) => ({ id: generateId(), type: 'image', props: { url, name: 'image.png', caption: '' }, content: [], children: [] });

const documentOf = (...urls: string[]) => JSON.stringify(urls.map(imageBlock));

const linkCardBlock = (props: Record<string, unknown>) => ({
  id: generateId(),
  type: 'linkCard',
  props: { url: 'https://example.com/post', title: 'A post', fetchStatus: 'ok', ...props },
  children: [],
});

const urlsIn = (description: string | null) => (JSON.parse(description ?? '[]') as { props: { url: string } }[]).map((block) => block.props.url);

/**
 * A media block may name only an attachment id, a key under the document's organization or a re-hosted asset.
 * A client write naming anything else is refused; the Yjs relay, whose writes must persist, blanks it.
 */
describe('Block media references', async () => {
  const call = await createAppClient();
  const attachmentId = generateId();
  const original = documentOf();
  let owner: TestTenant;
  let victim: TestTenant;
  let plan: TestEntityHierarchyPlan;

  const cdn = appConfig.s3.publicCDNUrl;
  const asset = `${appConfig.mediaAssetOrigin}/${'a'.repeat(64)}.png`;
  const ownKey = () => `${owner.organization.id}/${owner.user.id}/photo.webp`;
  const victimKey = () => `${victim.organization.id}/${victim.user.id}/contract.png`;

  const bypasses = (): [string, string][] => [
    ['a CDN-prefixed userinfo URL', `${cdn}@evil.example/pixel.png`],
    ['a CDN-prefixed hostname', `${cdn}.evil.example/pixel.png`],
    ['a protocol-relative URL', '//evil.example/pixel.png'],
    ['a backslash URL', '\\\\evil.example\\pixel.png'],
    ["another organization's key", victimKey()],
    ['a dot segment', `${owner.organization.id}/../${victimKey()}`],
    ['an encoded dot segment', `${owner.organization.id}/%2e%2e/${victimKey()}`],
    ['an encoded slash', `${owner.organization.id}/..%2f..%2f${victimKey()}`],
    ['an image host on the former allowlist', 'https://i.imgur.com/abc123.png'],
    ["an absolute URL on the app's own CDN", `${cdn}/${ownKey()}`],
  ];

  const putDescription = (description: string) =>
    call(updateAttachment, {
      path: { tenantId: owner.tenantId, organizationId: owner.organization.id, attachmentId },
      body: { ops: { description }, stx: mockStxFor('description') },
      headers: { ...defaultHeaders, Cookie: owner.sessionCookie },
    });

  const storedDescription = async () => {
    const [row] = await maintenanceDb
      .select({ description: attachmentsTable.description })
      .from(attachmentsTable)
      .where(eq(attachmentsTable.id, attachmentId));
    return row?.description ?? null;
  };

  const resetDescription = () => maintenanceDb.update(attachmentsTable).set({ description: original }).where(eq(attachmentsTable.id, attachmentId));

  const storedWelcomeText = async () => {
    const [row] = await maintenanceDb
      .select({ welcomeText: organizationsTable.welcomeText })
      .from(organizationsTable)
      .where(eq(organizationsTable.id, owner.organization.id));
    return row?.welcomeText ?? null;
  };

  const putWelcomeText = (welcomeText: string) =>
    call(updateOrganization, {
      path: { tenantId: owner.tenantId, organizationId: owner.organization.id },
      body: { welcomeText },
      headers: { ...defaultHeaders, Cookie: owner.sessionCookie },
    });

  beforeAll(async () => {
    owner = await createTestTenant(call, 'media-owner');
    victim = await createTestTenant(call, 'media-victim');
    plan = await seedAttachmentHome({ id: owner.organization.id, tenantId: owner.tenantId }, owner.user.id);
    await insertAttachmentIn(plan, { id: attachmentId, tenantId: owner.tenantId, description: original, createdBy: owner.user.id });
  });

  afterAll(async () => {
    await maintenanceDb.delete(attachmentsTable).where(eq(attachmentsTable.id, attachmentId));
    await cleanupEntityHierarchy(maintenanceDb, plan);
    await clearSecurityTestData();
  });

  describe('client writes', () => {
    it('must not load media from outside the organization via any of the bypass vectors', async () => {
      for (const [label, url] of bypasses()) {
        const { error, response } = await putDescription(documentOf(url));
        await expectRefusal({ response, error }, 400, 'invalid_request', label);
        expect(await storedDescription(), label).toBe(original);
      }
    });

    it('must not write the outside address of a refused client write to the log', async () => {
      const outside = 'https://outside.test/tracking-pixel.png?recipient=someone';
      const logged = (['info', 'warn', 'error'] as const).map((level) => vi.spyOn(log, level));
      try {
        const { error, response } = await putDescription(documentOf(outside));
        await expectRefusal({ response, error }, 400, 'invalid_request');
        expect(logged.some((spy) => spy.mock.calls.length > 0)).toBe(true);
        expect(JSON.stringify(logged.map((spy) => spy.mock.calls))).not.toContain('outside.test');
      } finally {
        for (const spy of logged) spy.mockRestore();
      }
    });

    it('must not store a malformed media block via a client write', async () => {
      const malformed = [
        [{ id: generateId(), type: 'image', props: 'https://evil.example/pixel.png', content: [], children: [] }],
        [{ id: generateId(), type: 'image', props: null, content: [], children: [] }],
        [{ id: generateId(), type: 7, props: {}, children: [imageBlock('//evil.example/pixel.png')] }],
      ];
      for (const blocks of malformed) {
        const { error, response } = await putDescription(JSON.stringify(blocks));
        await expectRefusal({ response, error }, 400, 'invalid_request', JSON.stringify(blocks));
        expect(await storedDescription()).toBe(original);
      }
    });

    // The walkers over a document recurse once per level: 400,000 levels exceed the stack.
    it('must not answer a server error to a description nested past the depth cap', async () => {
      const { error, response } = await putDescription(`${'['.repeat(400_000)}${']'.repeat(400_000)}`);
      await expectRefusal({ response, error }, 400, 'nested_too_deep');
      expect(await storedDescription()).toBe(original);
    });

    it('must not load media from outside the organization via an organization welcome text', async () => {
      const before = await storedWelcomeText();
      for (const url of ['//evil.example/pixel.png', victimKey()]) {
        const { error, response } = await putWelcomeText(documentOf(url));
        await expectRefusal({ response, error }, 400, 'invalid_request', url);
      }
      expect(await storedWelcomeText()).toBe(before);
    });

    it('must not load an image or a player from another site, or link to a script, via a link card', async () => {
      const refused = [
        { image: 'https://evil.example/pixel.png' },
        { icon: '//evil.example/favicon.png' },
        { url: 'javascript:alert(1)' },
        { playerUrl: 'https://login.evil.example/embed' },
      ];
      for (const props of refused) {
        const { error, response } = await putDescription(JSON.stringify([linkCardBlock(props)]));
        await expectRefusal({ response, error }, 400, 'invalid_request', JSON.stringify(props));
        expect(await storedDescription()).toBe(original);
      }

      const card = JSON.stringify([linkCardBlock({ image: asset, icon: asset, playerUrl: 'https://player.example.com/video/1' })]);
      expect((await putDescription(card)).response.status).toBe(200);
      await resetDescription();
    });

    it('stores an attachment id and a key under the own organization (positive control)', async () => {
      const valid = [generateId(), ownKey(), `/${ownKey()}`];
      const { response } = await putDescription(documentOf(...valid));
      expect(response.status).toBe(200);
      expect(urlsIn(await storedDescription())).toEqual(valid);
      await resetDescription();

      const welcomeText = documentOf(ownKey());
      expect((await putWelcomeText(welcomeText)).response.status).toBe(200);
      expect(await storedWelcomeText()).toBe(welcomeText);
    });
  });

  describe('relay writes', () => {
    it('must not persist media from outside the organization via a collaborative document', async () => {
      const valid = [generateId(), ownKey()];
      const refused = bypasses().map(([, url]) => url);

      const result = await materializeDescriptionOp({
        entityType: 'attachment',
        entityId: attachmentId,
        tenantId: owner.tenantId,
        organizationId: owner.organization.id,
        editors: [owner.user.id],
        editedAt: new Date().toISOString(),
        outsideWriteIds: [],
        description: documentOf(...refused, ...valid),
      });

      expect(result).toEqual({ sanitized: true });
      // Refused references are blanked in place, so the document keeps its shape; valid ones survive unchanged.
      expect(urlsIn(await storedDescription())).toEqual([...refused.map(() => ''), ...valid]);
      await resetDescription();
    });

    it('must not persist an image or a player from another site, or a link to a script, via a link card in a collaborative document', async () => {
      const result = await materializeDescriptionOp({
        entityType: 'attachment',
        entityId: attachmentId,
        tenantId: owner.tenantId,
        organizationId: owner.organization.id,
        editors: [owner.user.id],
        editedAt: new Date().toISOString(),
        outsideWriteIds: [],
        description: JSON.stringify([
          linkCardBlock({ image: 'https://evil.example/pixel.png', icon: asset, playerUrl: 'https://login.evil.example/embed' }),
          linkCardBlock({ url: 'javascript:alert(1)', image: asset }),
        ]),
      });

      expect(result).toEqual({ sanitized: true });
      const [external, script] = (JSON.parse((await storedDescription()) ?? '[]') as { props: Record<string, unknown> }[]).map(({ props }) => props);
      expect(external).toMatchObject({ url: 'https://example.com/post', title: 'A post', image: '', icon: asset, playerUrl: '' });
      expect(script).toEqual({ url: '', title: '', description: '', publisher: '', image: '', icon: '', playerUrl: '' });
      await resetDescription();
    });
  });
});

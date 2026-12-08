import { z } from '@hono/zod-openapi';
import { eq, inArray } from 'drizzle-orm';
import { type BatchCreateAttachmentsResponse, batchCreateAttachments } from 'sdk';
import type { TestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '#/core/context';
import { evolutionContract } from '#/core/schema-evolution/evolution-contract';
import { arrayDeltaSchema } from '#/core/stx/array-delta';
import { baseDb } from '#/db/db';
import { tenantRead } from '#/db/tenant-context';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { filterExistingProductIds } from '#/modules/entities/embedding-queries';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import { adminDb, createTestOrganization } from '../helpers';
import {
  attachmentBody,
  cleanupEntityHierarchy,
  homeColumns,
  insertAttachmentIn,
  joinAttachmentHome,
  seedAttachmentHome,
} from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser } from './helpers';

// The template declares no embedding: an attachment names others here by a single reference (`groupId`) and an id array.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const productEmbeddings = [
    { embeddedProductType: 'attachment', hostProductType: 'attachment', hostColumn: 'group' },
    { embeddedProductType: 'attachment', hostProductType: 'attachment', hostColumn: 'attachments' },
  ];
  return { ...actual, appConfig: { ...actual.appConfig, productEmbeddings } };
});

// An expand lens that renamed the id array: the update schema still takes the older name `files`.
vi.mock('shared/schema-evolution/lens-list', async () => {
  const { defineLens } = await import('shared/schema-evolution/define');
  const delta = { setRename: { from: 'files', to: 'attachments' } };
  return {
    lenses: [
      defineLens({ id: '2026-12-08-attachment-files-to-attachments', entityType: 'attachment', description: 'rename', phase: 'expand', delta }),
    ],
  };
});

setTestConfig({ enabledAuthStrategies: ['passkey'] });

/**
 * A host row stores the ids of the rows it embeds and answers with their fields: it keeps only the ids its writer reads.
 * A create in a home channel the caller cannot read answers as one in a home that does not exist.
 */
describe('Embedded ids and create homes', async () => {
  // A member reads only the attachments it created: the admin's rows stand in for a channel the member is not in.
  assumeMemberAttachmentPolicy({ read: 'own' });
  const call = await createAppClient();
  let organization: { id: string; tenantId: string };
  let admin: { id: string; sessionCookie: string };
  let member: { id: string; sessionCookie: string };
  let plan: TestEntityHierarchyPlan;
  const plans: TestEntityHierarchyPlan[] = [];
  const [readable, ownDraft, hidden, alsoHidden, othersDraft, deleted, foreign] = Array.from({ length: 7 }, () => generateId());
  const created = [generateId(), generateId()];

  const headers = (user: { sessionCookie: string }) => ({ ...defaultHeaders, Cookie: user.sessionCookie });

  // A stand-in for the guards' context: the member's memberships, scope and connection.
  const memberContext = async () => {
    const bindings = await baseDb.select().from(membershipsTable).where(eq(membershipsTable.userId, member.id));
    return {
      var: {
        actor: { kind: 'user', id: member.id, bindings, scopes: null },
        isSystemAdmin: false,
        db: baseDb,
        tenantId: organization.tenantId,
        organizationId: organization.id,
      },
    } as unknown as ActorContext;
  };

  beforeAll(async () => {
    organization = await createTestOrganization();
    admin = await createOrgUser(call, organization.tenantId, organization.id, 'embedded-admin', adminRole);
    member = await createOrgUser(call, organization.tenantId, organization.id, 'embedded-member', memberRole);
    plan = await seedAttachmentHome(organization, admin.id);
    plans.push(plan);
    await joinAttachmentHome(organization, plan, member.id);

    const insert = (id: string, createdBy: string, columns: Record<string, unknown> = {}) =>
      insertAttachmentIn(plan, { id, tenantId: organization.tenantId, createdBy, ...columns });
    await insert(readable, member.id);
    await insert(ownDraft, member.id, { publishedAt: null });
    await insert(hidden, admin.id);
    await insert(alsoHidden, admin.id);
    await insert(othersDraft, admin.id, { publishedAt: null });
    await insert(deleted, member.id, { deletedAt: new Date().toISOString(), deletedBy: member.id });

    const elsewhere = await createTestOrganization();
    const elsewherePlan = await seedAttachmentHome(elsewhere, admin.id);
    plans.push(elsewherePlan);
    await insertAttachmentIn(elsewherePlan, { id: foreign, tenantId: elsewhere.tenantId, createdBy: member.id });
  });

  afterAll(async () => {
    const ids = [readable, ownDraft, hidden, alsoHidden, othersDraft, deleted, foreign, ...created];
    await adminDb.delete(attachmentsTable).where(inArray(attachmentsTable.id, ids));
    await cleanupEntityHierarchy(adminDb, ...plans);
    await clearSecurityTestData();
  });

  it('keeps the ids of live rows of the organization the writer reads, its own drafts among them, in the order given', async () => {
    const ctx = await memberContext();
    const ids = [ownDraft, hidden, foreign, generateId(), othersDraft, deleted, readable];

    expect(await tenantRead(ctx, (readCtx) => filterExistingProductIds(readCtx, { entityType: 'attachment', ids }))).toEqual([ownDraft, readable]);
    // An id the stored host row holds stays: the Yjs materializer credits one editor for every editor's ids.
    const held = await tenantRead(ctx, (readCtx) =>
      filterExistingProductIds(readCtx, { entityType: 'attachment', ids: [hidden, alsoHidden], held: [hidden] }),
    );
    expect(held).toEqual([hidden]);
  });

  it('must not store or answer an embedded id of a create that the writer cannot read', async () => {
    const { data, response } = await call(batchCreateAttachments, {
      path: { tenantId: organization.tenantId, organizationId: organization.id },
      body: [attachmentBody(created[0], plan, { groupId: hidden }), attachmentBody(created[1], plan, { groupId: readable })],
      headers: headers(member),
    });
    expect(response.status).toBe(201);

    const answered = (data as BatchCreateAttachmentsResponse).results;
    expect(answered.map(({ id, groupId }) => ({ id, groupId }))).toEqual(
      expect.arrayContaining([
        { id: created[0], groupId: null },
        { id: created[1], groupId: readable },
      ]),
    );
    const stored = await adminDb.select({ groupId: attachmentsTable.groupId }).from(attachmentsTable).where(eq(attachmentsTable.id, created[0]));
    expect(stored).toEqual([{ groupId: null }]);
  });

  describe('an update', () => {
    // The template's attachment takes no id array in its update: a contract of its own declares one for the host column.
    const hostContract = evolutionContract.product('attachment', {
      createItem: z.object({ id: z.string() }),
      updateOps: { attachments: arrayDeltaSchema(z.string()), groupId: z.string() },
    });
    const stx = { mutationId: generateId(), sourceId: 'test', fieldTimestamps: {} };
    const entity = { attachments: [hidden], groupId: hidden, stx };
    const update = async (ops: Record<string, unknown>) =>
      tenantRead(await memberContext(), (readCtx) => hostContract.resolveUpdateOps(readCtx, entity, ops, stx));
    const add = (ids: string[]) => ({ add: ids, remove: [] });

    it('must not add an embedded id the writer cannot read, and keeps the ids the row holds', async () => {
      expect(await update({ attachments: add([alsoHidden, readable.toUpperCase()]) })).toMatchObject({
        changed: true,
        values: { attachments: [hidden, readable] },
      });
      expect(await update({ attachments: add([alsoHidden]) })).toEqual({ changed: false });
      expect(await update({ groupId: alsoHidden })).toEqual({ changed: false });
    });

    it('must not add one under an older name of the host column', async () => {
      // Sent under both names, the older one wins as the lens renames it.
      const ops = { attachments: add([readable]), files: add([alsoHidden, readable]) };
      expect(hostContract.updateBodySchema.safeParse({ ops, stx }).success).toBe(true);

      const resolved = await update(ops);
      expect(resolved).toMatchObject({ changed: true, values: { attachments: [hidden, readable] } });
      expect(JSON.stringify(resolved)).not.toContain(alsoHidden);
    });
  });

  it('answers a create in a home the caller cannot read as one in a home that does not exist', async () => {
    // The home a create names: a channel below the organization in the body, or else the organization in the path.
    const [homeKey] = Object.keys(homeColumns(plan));
    const unreadablePlan = homeKey ? await seedAttachmentHome(organization, admin.id) : undefined;
    if (unreadablePlan) plans.push(unreadablePlan);
    const unreadable = homeKey ? unreadablePlan?.channelIdColumns[homeKey] : (await createTestOrganization()).id;

    const createIn = async (homeId = generateId()) => {
      const { error, response } = await call(batchCreateAttachments, {
        path: { tenantId: organization.tenantId, organizationId: homeKey ? organization.id : homeId },
        body: [attachmentBody(generateId(), plan, homeKey ? { [homeKey]: homeId } : {})],
        headers: headers(member),
      });
      // The members a request echoes or stamps: its id, its path and its time.
      const { instance: _instance, path: _path, timestamp: _timestamp, ...body } = error as Record<string, unknown>;
      return { status: response.status, body };
    };

    const missing = await createIn();
    expect(missing.status).toBe(404);
    expect(await createIn(unreadable)).toEqual(missing);
  });
});

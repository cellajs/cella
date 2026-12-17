// review:unreviewed

import { and, asc, eq, isNull } from 'drizzle-orm';
import { updateAttachment } from 'sdk';
import { appConfig } from 'shared';
import { buildYjsSeed } from 'shared/documents/yjs-seed';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serviceSecret } from '#/env';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { yjsDocumentsTable, yjsUpdatesTable } from '#/modules/yjs/yjs-db';
import { maxLength } from '#/schemas';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { adminRole, defaultHeaders } from '../fixtures';
import { expectRefusal, maintenanceDb } from '../helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestOrgUser, type TestTenant } from './helpers';
import { holdAttachmentRow, lockWaiters, paragraph, seedAttachment } from './yjs-helpers';

/** A seed's state, for tests that need a document's first state and not its seed id. */
const seedState = (description: string | null) =>
  buildYjsSeed({ entityType: 'attachment', entityId: '00000000-0000-7000-8000-000000005eed' }, description).state;

setTestConfig({ enabledAuthMethods: ['passkey'] });

/** Materialize writes only in the entity's own scope, credited to the newest editor who may still update it. */
describe.skipIf(appConfig.services.yjs.enabled === false)('Yjs materialize scope', async () => {
  const call = await createAppClient();
  const { internalApp } = await import('#/lib/listeners');
  const original = paragraph('original');
  let owner: TestTenant;
  let other: TestTenant;
  let member: TestOrgUser;
  let admin: TestOrgUser;
  let attachment: Awaited<ReturnType<typeof seedAttachment>>;
  const removals: (() => Promise<void>)[] = [];

  const materialize = async (body: Record<string, unknown>, secret: string | null = serviceSecret('YJS_RELAY_SECRET')) => {
    const response = await internalApp.fetch(
      new Request('http://localhost/internal/yjs/materialize', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(secret === null ? {} : { 'x-yjs-relay-secret': secret }) },
        body: JSON.stringify(body),
      }),
      // The in-process call carries the loopback peer a co-hosted relay connects from.
      { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  const bodyFor = (
    scope: { tenantId: string; organizationId: string | null },
    text: string,
    editors: string[] = [owner.user.id],
    entityId = attachment.id,
  ) => ({ entityType: 'attachment', entityId, ...scope, editors, editedAt: new Date().toISOString(), description: paragraph(text) });

  const ownScope = () => ({ tenantId: owner.tenantId, organizationId: owner.organization.id });

  const stored = async () => attachment.read();

  beforeAll(async () => {
    owner = await createTestTenant(call, 'materialize-owner');
    other = await createTestTenant(call, 'materialize-other');
    // Members update only their own attachments ('own' in the permission config); `attachment` is the owner's.
    member = await createOrgUser(call, owner.tenantId, owner.organization.id, 'materialize-member');
    admin = await createOrgUser(call, owner.tenantId, owner.organization.id, 'materialize-admin', adminRole);
    attachment = await seedAttachment(owner, { description: original });
  });

  afterAll(async () => {
    await attachment.remove();
    for (const remove of removals) await remove();
    await clearSecurityTestData();
  });

  /** An owner's attachment with a collaborative document, in the state the relay seeds from the row. */
  const withDocument = async () => {
    const live = await seedAttachment(owner, { description: original });
    removals.push(async () => {
      await maintenanceDb.delete(yjsUpdatesTable).where(eq(yjsUpdatesTable.entityId, live.id));
      await maintenanceDb.delete(yjsDocumentsTable).where(eq(yjsDocumentsTable.entityId, live.id));
      await live.remove();
    });
    await maintenanceDb.insert(yjsDocumentsTable).values({
      entityType: 'attachment',
      entityId: live.id,
      ...ownScope(),
      state: Buffer.from(seedState(original)),
    });
    return live;
  };

  /** Writes the description through the REST API, which appends an outside write to the log. */
  const writeOutside = (entityId: string, text: string) =>
    call(updateAttachment, {
      path: { organizationId: owner.organization.id, tenantId: owner.tenantId, attachmentId: entityId },
      body: { ops: { description: paragraph(text) }, stx: mockStxFor('description') },
      headers: { ...defaultHeaders, Cookie: owner.sessionCookie },
    });

  const serverRowsOf = async (entityId: string) =>
    (
      await maintenanceDb
        .select({ id: yjsUpdatesTable.id })
        .from(yjsUpdatesTable)
        .where(and(eq(yjsUpdatesTable.entityId, entityId), isNull(yjsUpdatesTable.userId)))
        .orderBy(asc(yjsUpdatesTable.id))
    ).map((row) => row.id);

  it('must not write without the relay secret or with a wrong one', async () => {
    const refused = await materialize(bodyFor(ownScope(), 'no secret'), null);
    await expectRefusal(refused, 401, 'unauthorized');
    expect((await materialize(bodyFor(ownScope(), 'wrong secret'), `${serviceSecret('YJS_RELAY_SECRET')}x`)).status).toBe(401);
    expect((await stored())?.description).toBe(original);
  });

  it('refuses a body the schema rejects as every route does', async () => {
    const bodies = [
      { ...bodyFor(ownScope(), 'no editors'), editors: [] },
      { ...bodyFor(ownScope(), 'fractional row id'), outsideWriteIds: [1.5] },
      { ...bodyFor(ownScope(), 'too many row ids'), outsideWriteIds: Array.from({ length: 10_001 }, (_, i) => i + 1) },
    ];
    for (const refused of bodies) await expectRefusal(await materialize(refused), 400, 'invalid_request', refused.description);
    expect((await stored())?.description).toBe(original);
  });

  it('names the refusal of a description the entity never takes as it stands, which the relay shows its editors: 413 past its length, nested_too_deep past its depth', async () => {
    const long = JSON.stringify([
      { id: generateId(), type: 'paragraph', props: {}, content: [{ type: 'text', text: 'x'.repeat(maxLength.html), styles: {} }], children: [] },
    ]);
    const tooLong = bodyFor(ownScope(), 'too long');
    // Under the listener's body limit: the route's own cap on the description answers.
    expect(JSON.stringify({ ...tooLong, description: long }).length).toBeLessThan(appConfig.maxBodyBytes);
    await expectRefusal(await materialize({ ...tooLong, description: long }), 413, 'body_too_large');

    let deep: unknown[] = [];
    for (let level = 0; level < 70; level++) deep = [{ id: generateId(), type: 'bulletListItem', props: {}, content: [], children: deep }];
    await expectRefusal(await materialize({ ...bodyFor(ownScope(), 'too deep'), description: JSON.stringify(deep) }), 400, 'nested_too_deep');

    expect((await stored())?.description).toBe(original);
  });

  it("must not write through a body that names another tenant's organization", async () => {
    const forged = await materialize(bodyFor({ tenantId: owner.tenantId, organizationId: other.organization.id }, 'forged organization'));
    await expectRefusal(forged, 403, 'forbidden');
    // A document always belongs to an organization: a body with a null `organizationId` fails validation.
    const unscoped = await materialize(bodyFor({ tenantId: owner.tenantId, organizationId: null }, 'no organization'));
    await expectRefusal(unscoped, 400, 'invalid_request');
    expect((await stored())?.description).toBe(original);
  });

  it('must not write through a body that names another tenant', async () => {
    // The entity is not in the named tenant: the route answers 410, the status of a deleted entity.
    const { status, body } = await materialize(bodyFor({ tenantId: other.tenantId, organizationId: owner.organization.id }, 'forged tenant'));
    await expectRefusal({ status, body }, 410, 'not_found');
    expect((await stored())?.description).toBe(original);
  });

  it('must not write when no editor of the log may still update the entity', async () => {
    for (const editors of [[member.id], [generateId()]]) {
      const { status, body } = await materialize(bodyFor(ownScope(), 'no rightful editor', editors));
      await expectRefusal({ status, body }, 403, 'forbidden', editors.join());
    }
    expect(await stored()).toEqual({ description: original, updatedBy: null });
  });

  it('must not write while its tenant is suspended or deleted, as tenantGuard refuses every request there', async () => {
    const setStatus = async (status: 'active' | 'suspended' | 'deleted') => {
      await maintenanceDb.update(tenantsTable).set({ status }).where(eq(tenantsTable.id, owner.tenantId));
      invalidateCache.tenant(owner.tenantId);
    };
    try {
      for (const status of ['suspended', 'deleted'] as const) {
        await setStatus(status);
        // 403 keeps the relay's log for a retry once the tenant is active again.
        await expectRefusal(await materialize(bodyFor(ownScope(), `written while ${status}`)), 403, 'forbidden', status);
      }
    } finally {
      await setStatus('active');
    }
    expect(await stored()).toEqual({ description: original, updatedBy: null });
  });

  it('credits the newest editor who may still update the entity (positive control)', async () => {
    // Newest first: the member may not update the owner's attachment, and the admin edited after the owner.
    const editors = [member.id, admin.id, owner.user.id];
    const { status } = await materialize(bodyFor(ownScope(), 'written by the relay', editors));
    expect(status).toBe(200);
    const row = await stored();
    expect(row?.description).toContain('written by the relay');
    expect(row?.updatedBy).toBe(admin.id);
  });

  it('answers 410 for an entity that no longer exists, so the relay can drop its rows', async () => {
    const { status, body } = await materialize(bodyFor(ownScope(), 'too late', [owner.user.id], generateId()));
    await expectRefusal({ status, body }, 410, 'not_found');
  });

  it('must not write a merge that lacks an outside write of the document: 409, and the row keeps the write (12, X4)', async () => {
    const live = await withDocument();
    expect((await writeOutside(live.id, 'written outside')).response.status).toBe(200);
    const [serverRow] = await serverRowsOf(live.id);

    // A relay from before release 2 sends no ids, which reads as none.
    const legacy = bodyFor(ownScope(), 'stale merge', [owner.user.id], live.id);
    for (const outsideWriteIds of [[], [serverRow + 1], undefined]) {
      await expectRefusal(await materialize({ ...legacy, outsideWriteIds }), 409, 'field_conflict', String(outsideWriteIds));
    }
    expect((await live.read())?.description).toContain('written outside');
  });

  it('writes a merge whose window holds every outside write of the document (13, positive control)', async () => {
    const live = await withDocument();
    // Typed before the write: a merge that holds the write never loses to it.
    const merged = bodyFor(ownScope(), 'merged with the write', [owner.user.id], live.id);
    expect((await writeOutside(live.id, 'written outside')).response.status).toBe(200);
    const outsideWriteIds = await serverRowsOf(live.id);
    expect(outsideWriteIds).toHaveLength(1);

    // At the cap: the ids the window merged, and ids of rows long folded.
    const atCap = [...outsideWriteIds, ...Array.from({ length: 10_000 - outsideWriteIds.length }, (_, i) => Number.MAX_SAFE_INTEGER - i)];
    const { status } = await materialize({ ...merged, outsideWriteIds: atCap });
    expect(status).toBe(200);
    expect((await live.read())?.description).toContain('merged with the write');
    // The relay's own write records nothing.
    expect(await serverRowsOf(live.id)).toEqual(outsideWriteIds);
  });

  it('must not let a merge in flight overwrite an outside write that commits first: the row ends as the write, in both orders (14, X4)', async () => {
    const staleMerge = (entityId: string) => materialize({ ...bodyFor(ownScope(), 'stale merge', [owner.user.id], entityId), outsideWriteIds: [] });

    // The write takes the row first and commits its outside write; the merge lacks that row and is refused.
    const first = await withDocument();
    const heldFirst = await holdAttachmentRow(first.id);
    const write = writeOutside(first.id, 'written outside');
    await lockWaiters(1);
    const merge = staleMerge(first.id);
    await lockWaiters(2);
    heldFirst.release();
    await heldFirst.done;
    expect((await write).response.status).toBe(200);
    await expectRefusal(await merge, 409, 'field_conflict');
    expect((await first.read())?.description).toContain('written outside');

    // The merge takes the row first, with no outside write to miss; the write then writes over the merge.
    const second = await withDocument();
    const heldSecond = await holdAttachmentRow(second.id);
    const laterMerge = staleMerge(second.id);
    await lockWaiters(1);
    const laterWrite = writeOutside(second.id, 'written outside');
    await lockWaiters(2);
    heldSecond.release();
    await heldSecond.done;
    expect((await laterMerge).status).toBe(200);
    expect((await laterWrite).response.status).toBe(200);
    expect((await second.read())?.description).toContain('written outside');
    expect(await serverRowsOf(second.id)).toHaveLength(1);
  });
});

// review:unreviewed

import { and, count, eq, isNull } from 'drizzle-orm';
import { batchCreateAttachments, batchDeleteAttachments } from 'sdk';
import { appConfig } from 'shared';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import type { TestEntityHierarchyPlan } from 'shared/testing/test-entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { dropCachedTenant } from '#/middlewares/guard/tenant-cache';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { defaultHeaders, memberRole } from '../fixtures';
import { createTestOrganization, expectRejection, insertOrgMembership, maintenanceDb } from '../helpers';
import { attachmentBody, cleanupEntityHierarchy, joinAttachmentHome, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

/**
 * Row and mutation ids travel in sync payloads, where another member can learn them.
 * A replay must never return someone else's rows, nor tell a caller that a row they cannot read was deleted.
 */
describe('Idempotent attachment creates and deletes', async () => {
  assumeMemberAttachmentPolicy({ read: 1, update: 'own', delete: 'own' });
  const call = await createAppClient();
  let organization: { id: string };
  let plan: TestEntityHierarchyPlan;
  /** An organization in another tenant that the owner is a member of too. */
  let elsewhere: { id: string };
  let planElsewhere: TestEntityHierarchyPlan;
  let owner: { id: string; sessionCookie: string };
  let other: { id: string; sessionCookie: string };

  const bodyFor = (id: string, mutationId: string, home = plan) =>
    attachmentBody(id, home, {
      bucketName: appConfig.s3.privateBucketName,
      stx: { mutationId, sourceId: 'idempotency-test', fieldTimestamps: {} },
    });

  const create = async (
    as: { sessionCookie: string },
    body: ReturnType<typeof bodyFor> | ReturnType<typeof bodyFor>[],
    home: { id: string } = organization,
  ) => {
    const { data, error, response } = await call(batchCreateAttachments, {
      path: { organizationId: home.id },
      body: (Array.isArray(body) ? body : [body]) as never,
      headers: { ...defaultHeaders, Cookie: as.sessionCookie },
    });
    return { status: response.status, body: error, data: data?.results ?? [], rejectedIds: data?.rejectedIds ?? [] };
  };

  const remove = async (as: { sessionCookie: string }, ids: string[], mutationId: string) => {
    const { data, response } = await call(batchDeleteAttachments, {
      path: { organizationId: organization.id },
      body: { ids, stx: { mutationId, sourceId: 'idempotency-test' } },
      headers: { ...defaultHeaders, Cookie: as.sessionCookie },
    });
    return { status: response.status, rejectedIds: data?.rejectedIds };
  };

  const storedRow = async (id: string) => (await maintenanceDb.select().from(attachmentsTable).where(eq(attachmentsTable.id, id)))[0];

  const existingAttachments = async () => {
    const [{ total }] = await maintenanceDb
      .select({ total: count() })
      .from(attachmentsTable)
      .where(and(eq(attachmentsTable.organizationId, organization.id), isNull(attachmentsTable.deletedAt)));
    return total;
  };

  const limitAttachments = async (quota: number) => {
    const [tenant] = await maintenanceDb.select().from(tenantsTable).where(eq(tenantsTable.id, organization.id));
    const setRestrictions = async (restrictions: typeof tenant.restrictions) => {
      await maintenanceDb.update(tenantsTable).set({ restrictions }).where(eq(tenantsTable.id, organization.id));
      dropCachedTenant(organization.id);
    };
    onTestFinished(() => setRestrictions(tenant.restrictions));
    await setRestrictions({ ...tenant.restrictions, quotas: { ...tenant.restrictions.quotas, attachment: quota } });
  };

  beforeAll(async () => {
    organization = await createTestOrganization();
    owner = await createOrgUser(organization.id, 'idempotency-owner');
    other = await createOrgUser(organization.id, 'idempotency-other');
    plan = await seedAttachmentHome(organization, owner.id);
    for (const user of [owner, other]) await joinAttachmentHome(organization, plan, user.id);

    elsewhere = await createTestOrganization();
    planElsewhere = await seedAttachmentHome(elsewhere, owner.id);
    await joinAttachmentHome(elsewhere, planElsewhere, owner.id);
    await insertOrgMembership(owner.id, elsewhere, { role: memberRole, displayOrder: 2 });
  });

  afterAll(async () => {
    for (const { id } of [organization, elsewhere]) {
      await maintenanceDb.delete(attachmentsTable).where(eq(attachmentsTable.organizationId, id));
    }
    await cleanupEntityHierarchy(maintenanceDb, plan, planElsewhere);
    await clearSecurityTestData();
  });

  it("must not return another member's attachment via a replayed mutation id", async () => {
    const mutationId = generateId();
    const ownersId = generateId();
    expect((await create(owner, bodyFor(ownersId, mutationId))).status).toBe(201);

    const replayedId = generateId();
    const { status, data } = await create(other, bodyFor(replayedId, mutationId));
    expect(status).toBe(201);
    expect(data.map((row) => row.id)).toEqual([replayedId]);
    expect(data[0]?.createdBy?.id).toBe(other.id);
    expect((await storedRow(replayedId))?.createdBy).toBe(other.id);
    expect((await storedRow(ownersId))?.createdBy).toBe(owner.id);
  });

  it("must not return another member's attachment via its id", async () => {
    const ownersId = generateId();
    expect((await create(owner, bodyFor(ownersId, generateId()))).status).toBe(201);

    // Rejected like any taken id: nothing is created and nothing of the row is returned.
    const { status, data, rejectedIds } = await create(other, bodyFor(ownersId, generateId()));
    expect(status).toBe(200);
    expect(data).toEqual([]);
    expect(rejectedIds).toEqual([ownersId]);
    expect((await storedRow(ownersId))?.createdBy).toBe(owner.id);
  });

  it("must not respond to a replay on another tenant's path with the caller's rows from this one", async () => {
    const mutationId = generateId();
    const hereId = generateId();
    expect((await create(owner, bodyFor(hereId, mutationId))).status).toBe(201);

    // The same user sends the same row in the other tenant they belong to: nothing of this tenant comes back.
    const { data } = await create(owner, bodyFor(hereId, mutationId, planElsewhere), elsewhere);
    expect(data).toEqual([]);
    expect(await storedRow(hereId)).toMatchObject({ organizationId: organization.id });
  });

  it("responds to a replay of the caller's own create with its rows before the CDC worker saw them (positive control)", async () => {
    const id = generateId();
    const body = bodyFor(id, generateId());
    expect((await create(owner, body)).status).toBe(201);

    // The row exists already, so only the replay check can hand it back: 200, since this request created nothing.
    const { status, data } = await create(owner, body);
    expect(status).toBe(200);
    expect(data.map((row) => row.id)).toEqual([id]);
  });

  it('creates the new rows of a batch that repeats a row it already wrote', async () => {
    const first = generateId();
    expect((await create(owner, bodyFor(first, generateId()))).status).toBe(201);

    const second = generateId();
    const { status, data } = await create(owner, [bodyFor(first, generateId()), bodyFor(second, generateId())]);
    expect(status).toBe(201);
    expect(data.map((row) => row.id).sort()).toEqual([first, second].sort());
    expect((await storedRow(second))?.createdBy).toBe(owner.id);
  });

  it('responds to two attempts of one create sent at the same time with its row', async () => {
    const id = generateId();
    const body = bodyFor(id, generateId());

    const results = await Promise.all([create(owner, body), create(owner, body)]);
    for (const { data } of results) expect(data.map((row) => row.id)).toEqual([id]);
  });

  it('responds to a replay of an edited row with its current state', async () => {
    const id = generateId();
    const body = bodyFor(id, generateId());
    expect((await create(owner, body)).status).toBe(201);
    // An edit stamps the row with its own mutation id, so a lookup by the create's mutation id would miss the row.
    await maintenanceDb
      .update(attachmentsTable)
      .set({ name: 'Edited', stx: { mutationId: generateId(), sourceId: 'idempotency-test', fieldTimestamps: {} } })
      .where(eq(attachmentsTable.id, id));

    const { status, data } = await create(owner, body);
    expect(status).toBe(200);
    expect(data).toMatchObject([{ id, name: 'Edited' }]);
  });

  it('must not bring a deleted row back via a replay of its create', async () => {
    const id = generateId();
    const body = bodyFor(id, generateId());
    expect((await create(owner, body)).status).toBe(201);
    await maintenanceDb.update(attachmentsTable).set({ deletedAt: new Date().toISOString(), deletedBy: owner.id }).where(eq(attachmentsTable.id, id));

    const { status, data, rejectedIds } = await create(owner, body);
    expect(status).toBe(200);
    expect(data).toEqual([]);
    expect(rejectedIds).toEqual([id]);
    expect((await storedRow(id))?.deletedAt).not.toBeNull();
  });

  it('rejects a create past the tenant quota with 403 restrict_by_app, and still responds to a replay of rows it wrote', async () => {
    const body = bodyFor(generateId(), generateId());
    expect((await create(owner, body)).status).toBe(201);
    // The stored row counts though CDC (absent here) never counted it: 1 stored and 2 more exceed a quota of 2.
    await limitAttachments(2);

    const overQuota = await call(batchCreateAttachments, {
      path: { organizationId: organization.id },
      body: [bodyFor(generateId(), generateId()), bodyFor(generateId(), generateId())] as never,
      headers: { ...defaultHeaders, Cookie: owner.sessionCookie },
    });
    await expectRejection(overQuota, 403, 'restrict_by_app');

    // Positive control: a replay creates nothing, so the full quota lets it through.
    expect((await create(owner, body)).status).toBe(200);
  });

  it('must not let concurrent creates exceed the tenant quota', async () => {
    const held = await existingAttachments();
    await limitAttachments(held + 1);

    // One member's ten creates race for the one free slot: each counts the rows the others committed.
    const results = await Promise.all(Array.from({ length: 10 }, () => create(owner, bodyFor(generateId(), generateId()))));
    expect(results.filter(({ status }) => status === 201)).toHaveLength(1);
    for (const result of results.filter(({ status }) => status !== 201)) await expectRejection(result, 403, 'restrict_by_app');
    expect(await existingAttachments()).toBe(held + 1);
  });

  it('responds to two attempts of one create at the last free slot with its row (positive control)', async () => {
    await limitAttachments((await existingAttachments()) + 1);
    const id = generateId();
    const body = bodyFor(id, generateId());

    const results = await Promise.all([create(owner, body), create(owner, body)]);
    for (const { data } of results) expect(data.map((row) => row.id)).toEqual([id]);
  });

  it('responds to a replay of a batch larger than the tenant quota with its rows', async () => {
    const batch = [bodyFor(generateId(), generateId()), bodyFor(generateId(), generateId())];
    expect((await create(owner, batch)).status).toBe(201);
    await limitAttachments(1);

    // The batch outgrew the quota after it was written; its replay creates nothing, so no quota applies.
    const { status, data } = await create(owner, batch);
    expect(status).toBe(200);
    expect(data.map((row) => row.id).sort()).toEqual(batch.map((item) => item.id).sort());
  });

  // A resent delete must not return 403 for rows its first attempt deleted: the client would put them back.
  it('responds to a delete sent again as to its first attempt, and counts a row an earlier delete removed as deleted', async () => {
    const [removedBefore, removedNow] = [generateId(), generateId()];
    for (const id of [removedBefore, removedNow]) expect((await create(owner, bodyFor(id, generateId()))).status).toBe(201);
    expect((await remove(owner, [removedBefore], generateId())).status).toBe(200);

    const mutationId = generateId();
    const first = await remove(owner, [removedBefore, removedNow], mutationId);
    expect(first).toEqual({ status: 200, rejectedIds: [] });
    expect(await remove(owner, [removedBefore, removedNow], mutationId)).toEqual(first);
    expect((await storedRow(removedNow))?.deletedAt).not.toBeNull();
  });

  it('must not tell a member that a row they cannot read was deleted, via a delete of its id', async () => {
    const [readable, draft] = [generateId(), generateId()];
    expect((await create(owner, [bodyFor(readable, generateId()), { ...bodyFor(draft, generateId()), draft: true }])).status).toBe(201);
    expect((await remove(owner, [readable, draft], generateId())).rejectedIds).toEqual([]);

    // Rejected like an id no row has.
    for (const id of [draft, generateId()]) expect((await remove(other, [id], generateId())).status).toBe(403);
    // Positive control: the deleted row the member could read counts as deleted, and stays the owner's delete.
    expect(await remove(other, [readable], generateId())).toEqual({ status: 200, rejectedIds: [] });
    expect((await storedRow(readable))?.deletedBy).toBe(owner.id);
  });
});

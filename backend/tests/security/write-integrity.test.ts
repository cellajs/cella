// review:unreviewed

import { eq, inArray } from 'drizzle-orm';
import { batchCreateAttachments, batchDeleteAttachments, batchUpdateAttachments, updateAttachment } from 'sdk';
import type { TestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { maxClockSkewMs, parseHLC } from '#/core/stx/hlc';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { adminRole, defaultHeaders } from '../fixtures';
import { maintenanceDb } from '../helpers';
import { attachmentBody, cleanupEntityHierarchy, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

/** Within the 16 millis digits an HLC timestamp takes, and far past any wall clock. */
const farFutureTimestamp = '9999999999999999:0000:abcde';

type RenameStx = ReturnType<typeof mockStxFor>;

/**
 * Field edits merge by HLC timestamps from one clock per process: all tenants share it, and client timestamps advance it.
 * An HLC timestamp from any tenant must not order every later write, and a delete must not pass as the previous writer's edit.
 */
describe('Write integrity', async () => {
  const call = await createAppClient();
  let victim: TestTenant;
  let attacker: TestTenant;
  let deleter: { id: string; sessionCookie: string };
  const plans: TestEntityHierarchyPlan[] = [];
  const created: string[] = [];

  const orgOf = (tenant: TestTenant) => ({ id: tenant.organization.id, tenantId: tenant.tenantId });
  const headers = (cookie: string) => ({ ...defaultHeaders, Cookie: cookie });

  const createIn = async (tenant: TestTenant, plan: TestEntityHierarchyPlan, fields: Record<string, unknown> = {}) => {
    const id = generateId();
    created.push(id);
    const { response } = await call(batchCreateAttachments, {
      path: { tenantId: tenant.tenantId, organizationId: tenant.organization.id },
      body: [attachmentBody(id, plan, fields)],
      headers: headers(tenant.sessionCookie),
    });
    return { id, status: response.status };
  };

  const renameAs = (cookie: string, id: string, name: string, stx: RenameStx) =>
    call(updateAttachment, {
      path: { tenantId: victim.tenantId, organizationId: victim.organization.id, attachmentId: id },
      body: { ops: { name }, stx },
      headers: headers(cookie),
    });

  const rename = async (id: string, name: string, stx: RenameStx) => (await renameAs(victim.sessionCookie, id, name, stx)).response.status;

  const remove = async (body: { ids: string[]; stx?: { mutationId: string; sourceId: string } }) => {
    const { response } = await call(batchDeleteAttachments, {
      path: { tenantId: victim.tenantId, organizationId: victim.organization.id },
      body,
      headers: headers(deleter.sessionCookie),
    });
    return response.status;
  };

  const storedRow = async (id: string) => (await maintenanceDb.select().from(attachmentsTable).where(eq(attachmentsTable.id, id)))[0];

  const nameTimestampMillis = async (id: string) => parseHLC((await storedRow(id)).stx.fieldTimestamps.name)?.timestamp;

  beforeAll(async () => {
    victim = await createTestTenant(call, 'write-integrity-victim');
    attacker = await createTestTenant(call, 'write-integrity-attacker');
    deleter = await createOrgUser(call, victim.tenantId, victim.organization.id, 'write-integrity-deleter', adminRole);
    for (const tenant of [victim, attacker]) plans.push(await seedAttachmentHome(orgOf(tenant), tenant.user.id));
  });

  afterAll(async () => {
    await maintenanceDb.delete(attachmentsTable).where(inArray(attachmentsTable.id, created));
    await cleanupEntityHierarchy(maintenanceDb, ...plans);
    await clearSecurityTestData();
  });

  it("must not let one request's HLC timestamp move the server clock past the skew bound", async () => {
    const [victimPlan, attackerPlan] = plans;
    const { id } = await createIn(victim, victimPlan);

    // Accepted, not refused: a device whose clock runs fast still creates, and its HLC timestamp moves nothing.
    const poison = await createIn(attacker, attackerPlan, {
      stx: { mutationId: generateId(), sourceId: 'attacker', fieldTimestamps: { name: farFutureTimestamp } },
    });
    expect(poison.status).toBe(201);

    expect(await rename(id, 'On arrival', mockStxFor())).toBe(200);
    expect(await nameTimestampMillis(id)).toBeLessThanOrEqual(BigInt(Date.now() + maxClockSkewMs));

    // The victim's next edit, made after that one, wins.
    expect(await rename(id, 'Edited later', mockStxFor('name'))).toBe(200);
    expect((await storedRow(id)).name).toBe('Edited later');
  });

  it('must not let an edit timestamped in the future hold its field against the next edit', async () => {
    const { id } = await createIn(victim, plans[0]);
    const inTheFuture = { ...mockStxFor(), fieldTimestamps: { name: `${Date.now() + maxClockSkewMs / 2}:0000:abcde` } };
    expect((await renameAs(deleter.sessionCookie, id, 'Held', inTheFuture)).response.status).toBe(200);

    expect(await rename(id, 'Next edit', mockStxFor('name'))).toBe(200);
    expect((await storedRow(id)).name).toBe('Next edit');
  });

  it('must not let a far-future HLC timestamp a row holds keep its field or move the server clock', async () => {
    const [victimPlan] = plans;
    const timestampedOver = await createIn(victim, victimPlan);
    const arrivedOver = await createIn(victim, victimPlan);
    for (const { id } of [timestampedOver, arrivedOver]) {
      const { stx } = await storedRow(id);
      await maintenanceDb
        .update(attachmentsTable)
        .set({ stx: { ...stx, fieldTimestamps: { name: farFutureTimestamp } } })
        .where(eq(attachmentsTable.id, id));
    }

    expect(await rename(timestampedOver.id, 'Timestamped', mockStxFor('name'))).toBe(200);
    expect((await storedRow(timestampedOver.id)).name).toBe('Timestamped');

    expect(await rename(arrivedOver.id, 'On arrival', mockStxFor())).toBe(200);
    expect(await nameTimestampMillis(arrivedOver.id)).toBeLessThanOrEqual(BigInt(Date.now() + maxClockSkewMs));
  });

  it('must not let an edit that loses every field rewrite the row', async () => {
    const [victimPlan] = plans;
    const { id } = await createIn(victim, victimPlan);
    // The victim's rename, made a second before the rival's and sent after it.
    const lostStx = { ...mockStxFor(), fieldTimestamps: { name: `${Date.now() - 1000}:0000:aaaaa` } };
    expect((await renameAs(deleter.sessionCookie, id, 'Rival', mockStxFor('name'))).response.status).toBe(200);
    const { updatedAt, updatedBy, stx } = await storedRow(id);

    // The loser must not become the row's writer, move its tag or send every reader a change.
    const { response, data } = await renameAs(victim.sessionCookie, id, 'Lost', lostStx);
    expect(response.status).toBe(200);
    expect(data).toMatchObject({ name: 'Rival' });
    expect(await storedRow(id)).toMatchObject({ name: 'Rival', updatedAt, updatedBy, stx });
  });

  it('must not let a batch sent again rewrite its rows', async () => {
    const [victimPlan] = plans;
    const arrived = await createIn(victim, victimPlan);
    const timestamped = await createIn(victim, victimPlan);
    const body = [
      { id: arrived.id, ops: { name: 'Batched on arrival' }, stx: mockStxFor() },
      { id: timestamped.id, ops: { name: 'Batched with a timestamp' }, stx: mockStxFor('name') },
    ];
    const send = () =>
      call(batchUpdateAttachments, {
        path: { tenantId: victim.tenantId, organizationId: victim.organization.id },
        body,
        headers: headers(victim.sessionCookie),
      });
    const storedRows = async () => [await storedRow(arrived.id), await storedRow(timestamped.id)];

    expect((await send()).response.status).toBe(200);
    const stored = await storedRows();

    // The first answer was lost: the client sends the same batch again.
    const { response, data } = await send();
    expect(response.status).toBe(200);
    expect(data).toMatchObject({
      results: [
        { id: arrived.id, name: 'Batched on arrival' },
        { id: timestamped.id, name: 'Batched with a timestamp' },
      ],
      refusedIds: [],
    });
    expect(await storedRows()).toEqual(stored);
  });

  it('must record a delete with its own stx', async () => {
    const [victimPlan] = plans;
    const withStx = await createIn(victim, victimPlan);
    const withoutStx = await createIn(victim, victimPlan);
    for (const { id } of [withStx, withoutStx]) expect(await rename(id, 'Renamed', { ...mockStxFor('name'), sourceId: 'tab-owner' })).toBe(200);
    const { fieldTimestamps } = (await storedRow(withStx.id)).stx;

    // Another member deletes from their tab; the owner's tab must not take the delete for its own echo.
    const stx = { mutationId: generateId(), sourceId: 'tab-deleter' };
    expect(await remove({ ids: [withStx.id], stx })).toBe(200);
    expect(await remove({ ids: [withoutStx.id] })).toBe(200);

    expect((await storedRow(withStx.id)).stx).toEqual({ ...stx, fieldTimestamps });
    // A client that sends no stx (an API key) gets a server stx, which no tab takes for its own.
    const { stx: serverStx } = await storedRow(withoutStx.id);
    expect(serverStx).toMatchObject({ sourceId: 'server' });
  });
});

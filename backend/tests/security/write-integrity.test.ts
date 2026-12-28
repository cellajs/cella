// review:unreviewed

import { eq, inArray } from 'drizzle-orm';
import { batchCreateAttachments, batchUpdateAttachments, updateAttachment } from 'sdk';
import type { TestEntityHierarchyPlan } from 'shared/testing/test-entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { adminRole, defaultHeaders } from '../fixtures';
import { maintenanceDb } from '../helpers';
import { attachmentBody, cleanupEntityHierarchy, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

/** The latest time a request can send, far past any wall clock. */
const farFuture = Number.MAX_SAFE_INTEGER;

type RenameStx = ReturnType<typeof mockStxFor>;

/**
 * Field edits merge by the times clients send: a time from a fast or forged clock must not order the writes of anyone after it.
 */
describe('Write integrity', async () => {
  const call = await createAppClient();
  let victim: TestTenant;
  let attacker: TestTenant;
  let colleague: { id: string; sessionCookie: string };
  const plans: TestEntityHierarchyPlan[] = [];
  const created: string[] = [];

  const headers = (cookie: string) => ({ ...defaultHeaders, Cookie: cookie });

  const createIn = async (tenant: TestTenant, plan: TestEntityHierarchyPlan) => {
    const id = generateId();
    created.push(id);
    await call(batchCreateAttachments, {
      path: { organizationId: tenant.organization.id },
      body: [attachmentBody(id, plan)],
      headers: headers(tenant.sessionCookie),
    });
    return { id };
  };

  const renameAs = (cookie: string, id: string, name: string, stx: RenameStx, { organization } = victim) =>
    call(updateAttachment, {
      path: { organizationId: organization.id, attachmentId: id },
      body: { ops: { name }, stx },
      headers: headers(cookie),
    });

  const rename = async (id: string, name: string, stx: RenameStx) => (await renameAs(victim.sessionCookie, id, name, stx)).response.status;

  const storedRow = async (id: string) => (await maintenanceDb.select().from(attachmentsTable).where(eq(attachmentsTable.id, id)))[0];

  const nameTime = async (id: string) => (await storedRow(id)).stx.fieldTimestamps.name;

  beforeAll(async () => {
    victim = await createTestTenant('write-integrity-victim');
    attacker = await createTestTenant('write-integrity-attacker');
    colleague = await createOrgUser(victim.organization.id, 'write-integrity-colleague', adminRole);
    for (const tenant of [victim, attacker]) plans.push(await seedAttachmentHome(tenant.organization, tenant.user.id));
  });

  afterAll(async () => {
    await maintenanceDb.delete(attachmentsTable).where(inArray(attachmentsTable.id, created));
    await cleanupEntityHierarchy(maintenanceDb, ...plans);
    await clearSecurityTestData();
  });

  it("must not let one tenant's far-future time order another tenant's writes", async () => {
    const [victimPlan, attackerPlan] = plans;
    const { id } = await createIn(victim, victimPlan);

    // Accepted, not rejected: a device whose clock runs fast still edits, and its edit counts as made now.
    const poison = await createIn(attacker, attackerPlan);
    const poisoned = await renameAs(attacker.sessionCookie, poison.id, 'Poison', { fieldTimestamps: { name: farFuture } }, attacker);
    expect(poisoned.response.status).toBe(200);
    expect(await nameTime(poison.id)).toBeLessThanOrEqual(Date.now());

    expect(await rename(id, 'On arrival', mockStxFor())).toBe(200);
    expect(await nameTime(id)).toBeLessThanOrEqual(Date.now());

    // The victim's next edit, made after that one, wins.
    expect(await rename(id, 'Edited later', mockStxFor('name'))).toBe(200);
    expect((await storedRow(id)).name).toBe('Edited later');
  });

  it('must not let an edit timestamped in the future hold its field against the next edit', async () => {
    const { id } = await createIn(victim, plans[0]);
    const inTheFuture = { fieldTimestamps: { name: Date.now() + 30_000 } };
    expect((await renameAs(colleague.sessionCookie, id, 'Held', inTheFuture)).response.status).toBe(200);

    expect(await rename(id, 'Next edit', mockStxFor('name'))).toBe(200);
    expect((await storedRow(id)).name).toBe('Next edit');
  });

  it('must not let a far-future time a row holds keep its field', async () => {
    const [victimPlan] = plans;
    const timestampedOver = await createIn(victim, victimPlan);
    const arrivedOver = await createIn(victim, victimPlan);
    for (const { id } of [timestampedOver, arrivedOver]) {
      const stx = { fieldTimestamps: { name: Date.now() + 3_600_000 } };
      await maintenanceDb.update(attachmentsTable).set({ stx }).where(eq(attachmentsTable.id, id));
    }

    expect(await rename(timestampedOver.id, 'Timestamped', mockStxFor('name'))).toBe(200);
    expect((await storedRow(timestampedOver.id)).name).toBe('Timestamped');

    expect(await rename(arrivedOver.id, 'On arrival', mockStxFor())).toBe(200);
    expect((await storedRow(arrivedOver.id)).name).toBe('On arrival');
  });

  it('must not let an edit that loses every field rewrite the row', async () => {
    const [victimPlan] = plans;
    const { id } = await createIn(victim, victimPlan);
    // The victim's rename, made a second before the rival's and sent after it.
    const lostStx = { fieldTimestamps: { name: Date.now() - 1000 } };
    expect((await renameAs(colleague.sessionCookie, id, 'Rival', mockStxFor('name'))).response.status).toBe(200);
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
        path: { organizationId: victim.organization.id },
        body,
        headers: headers(victim.sessionCookie),
      });
    const storedRows = async () => [await storedRow(arrived.id), await storedRow(timestamped.id)];

    expect((await send()).response.status).toBe(200);
    const stored = await storedRows();

    // The first response was lost: the client sends the same batch again.
    const { response, data } = await send();
    expect(response.status).toBe(200);
    expect(data).toMatchObject({
      results: [
        { id: arrived.id, name: 'Batched on arrival' },
        { id: timestamped.id, name: 'Batched with a timestamp' },
      ],
      rejectedIds: [],
    });
    expect(await storedRows()).toEqual(stored);
  });
});

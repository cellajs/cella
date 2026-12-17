// review:unreviewed

import { sql } from 'drizzle-orm';
import { appConfig, type ChannelEntityType, hierarchy } from 'shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db, getSeedDb } from '#/db/db';
import { buildInsertableProduct } from '#/mocks';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { computeChannelCounters, recountChannelCounters } from '#/modules/entities/counters-queries';
import { getEntityTable } from '#/tables';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './security/helpers';
import { createAppClient } from './test-client';
import { setTestConfig } from './test-utils';

const seedDb = getSeedDb();

setTestConfig({ enabledAuthMethods: ['passkey'] });

/**
 * Recalculation must agree with CDC's incremental writes: `sequence` is the max seq CDC wrote, `e:f:{type}` the max
 * seq per type, `e:c:{type}` the count of existing published rows.
 */
describe('recountChannelCounters (sequence + frontier)', async () => {
  const call = await createAppClient();
  let tenant: TestTenant;

  // All rows share ancestor ids: they roll into one home node to assert on.
  const PRODUCT = 'attachment';
  const ANCESTORS = hierarchy.getOrderedAncestors(PRODUCT); // deepest → root
  // Nullable ancestors stay null: the rows home at the deepest strict ancestor.
  const nullableAncestors = new Set<string>(hierarchy.getNullableAncestors(PRODUCT));
  const deeperAncestorIds = Object.fromEntries(
    ANCESTORS.filter((type) => type !== 'organization' && !nullableAncestors.has(type)).map((type) => [type, crypto.randomUUID()]),
  );
  const homeChannelId = () => {
    const deepest = ANCESTORS.find((type) => type === 'organization' || !nullableAncestors.has(type));
    return !deepest || deepest === 'organization' ? tenant.organization.id : deeperAncestorIds[deepest];
  };
  const ancestorColumns = (orgId: string) =>
    Object.fromEntries(
      ANCESTORS.map((type) => [appConfig.entityIdColumnKeys[type], type === 'organization' ? orgId : (deeperAncestorIds[type] ?? null)]),
    );

  beforeAll(async () => {
    tenant = await createTestTenant(call, 'recalc-sequence');

    // The FKs need a channel row per strict deeper ancestor, inserted root-first (none in the template).
    for (const type of [...ANCESTORS].reverse().filter((type) => type in deeperAncestorIds)) {
      const ownAncestors = Object.fromEntries(
        hierarchy
          .getOrderedAncestors(type as ChannelEntityType)
          .map((ancestor) => [
            appConfig.entityIdColumnKeys[ancestor],
            ancestor === 'organization' ? tenant.organization.id : (deeperAncestorIds[ancestor] ?? null),
          ]),
      );
      await seedDb.insert(getEntityTable(type as ChannelEntityType)).values({
        id: deeperAncestorIds[type],
        tenantId: tenant.tenantId,
        ...ownAncestors,
        name: `recalc ${type}`,
        slug: `recalc-${type}-${deeperAncestorIds[type].slice(0, 8)}`,
        createdBy: tenant.user.id,
      } as never);
    }

    const base = (key: string, seq: number, extra: Record<string, unknown> = {}) =>
      // Audit users are nulled: mock ids have no users rows and the columns are nullable FKs.
      buildInsertableProduct(
        PRODUCT,
        { tenantId: tenant.tenantId, ...ancestorColumns(tenant.organization.id), createdBy: null, updatedBy: null, deletedBy: null, seq, ...extra },
        key,
      );

    await seedDb.insert(attachmentsTable).values([
      base('recalc:a1', 41) as never,
      base('recalc:a2', 44) as never,
      // Tombstone keeps its seq: counts exclude it, frontier includes it.
      base('recalc:a3', 47, { deletedAt: '2026-07-10T00:00:00.000Z' }) as never,
    ]);
  });

  afterAll(async () => {
    await seedDb.execute(sql`DELETE FROM attachments WHERE organization_id = ${tenant.organization.id}`);
    await seedDb.execute(sql`DELETE FROM channel_counters WHERE channel_key = ${tenant.organization.id}`);
    const home = homeChannelId();
    if (home !== tenant.organization.id) {
      await seedDb.execute(sql`DELETE FROM channel_counters WHERE channel_key = ${home}`);
    }
    await clearSecurityTestData();
  });

  const readCounts = async (channelKey: string) => {
    const [counterRow] = await db.select({ counts: channelCountersTable.counts }).from(channelCountersTable).where(sql`channel_key = ${channelKey}`);
    return counterRow;
  };

  it('rebuilds sequence, frontier, subtree and home counters from row state', async () => {
    // Recalculation is an admin path: it reads every RLS table in a transaction without a tenant.
    await recountChannelCounters({ var: { db: seedDb } });

    const orgRow = await readCounts(tenant.organization.id);
    const orgCounts = orgRow.counts as Record<string, number>;
    // Sequence reservation counter: max seq across sequenced product rows.
    expect(orgCounts.sequence).toBe(47);
    // Organization frontier includes tombstones (they keep their seq for delta reads).
    expect(orgCounts[`e:f:${PRODUCT}`]).toBe(47);
    // The subtree count of existing rows excludes the soft-deleted row.
    expect(orgCounts[`e:c:${PRODUCT}`]).toBe(2);

    // Home keys go to the home node, the deepest strict ancestor.
    const homeCounts = (await readCounts(homeChannelId())).counts as Record<string, number>;
    expect(homeCounts[`e:c:h:${PRODUCT}`]).toBe(2);
  });

  it('counts the same without writing, for the worker to compare with', async () => {
    await recountChannelCounters({ var: { db: seedDb } });
    const [stored] = await db
      .select({ counts: channelCountersTable.counts })
      .from(channelCountersTable)
      .where(sql`channel_key = ${tenant.organization.id}`);

    const counted = (await computeChannelCounters({ var: { db: seedDb } })).get(tenant.organization.id);

    // One SQL body serves both: each key the count yields holds the value the rebuild stored.
    expect(counted).toBeDefined();
    for (const [key, value] of Object.entries(counted ?? {})) expect((stored.counts as Record<string, number>)[key], key).toBe(value);
    expect(counted?.sequence).toBe(47);
  });

  it('must not set the sequence counter or a frontier back via a rebuild that counts less than is stored', async () => {
    // Values up to 60 were handed out that no table row shows: in flight, or held by rows deleted since.
    await seedDb.execute(sql`
      UPDATE channel_counters SET counts = counts || ${JSON.stringify({ sequence: 60, [`e:f:${PRODUCT}`]: 60, [`e:c:${PRODUCT}`]: 9 })}::jsonb
      WHERE channel_key = ${tenant.organization.id}
    `);

    await recountChannelCounters({ var: { db: seedDb } });

    const [row] = await db
      .select({ counts: channelCountersTable.counts })
      .from(channelCountersTable)
      .where(sql`channel_key = ${tenant.organization.id}`);
    const counts = row.counts as Record<string, number>;
    expect(counts.sequence).toBe(60);
    expect(counts[`e:f:${PRODUCT}`]).toBe(60);
    // Positive control: a plain count is replaced by what the tables hold.
    expect(counts[`e:c:${PRODUCT}`]).toBe(2);
  });

  it('must not leave the count of a home standing whose rows are all gone, nor take back a sequence value or a frontier', async () => {
    await recountChannelCounters({ var: { db: seedDb } });
    const orgBefore = (await readCounts(tenant.organization.id)).counts;
    const homeBefore = (await readCounts(homeChannelId())).counts;
    expect(homeBefore[`e:c:h:${PRODUCT}`]).toBe(2);
    expect(orgBefore.sequence).toBeGreaterThanOrEqual(47);

    // With every row gone, the recount yields no entry for the home's count.
    await seedDb.execute(sql`DELETE FROM attachments WHERE organization_id = ${tenant.organization.id}`);
    await recountChannelCounters({ var: { db: seedDb } });

    const org = (await readCounts(tenant.organization.id)).counts;
    const home = (await readCounts(homeChannelId())).counts;
    expect(home[`e:c:h:${PRODUCT}`]).toBe(0);
    expect(org[`e:c:${PRODUCT}`]).toBe(0);
    // The values that were handed out stay handed out: a client holds them as its cursor.
    expect(org.sequence).toBe(orgBefore.sequence);
    expect(org[`e:f:${PRODUCT}`]).toBe(orgBefore[`e:f:${PRODUCT}`]);
  });
});

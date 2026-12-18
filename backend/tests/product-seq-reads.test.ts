// review:unreviewed

import { z } from '@hono/zod-openapi';
import { type ProductEntityType, productBindingOf } from 'shared';
import { buildTestEntityHierarchyPlan, type TestEntityHierarchyPlan, toStrictHomePlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getMaintenanceDb } from '#/db/db';
import { hasPublishedAt } from '#/db/utils/draft-rows';
import { buildInsertableProduct } from '#/mocks';
import { getEntityTable } from '#/tables';
import { defaultHeaders } from './fixtures';
import { seedEntityHierarchy } from './hierarchy-helpers';
import { type ProductRangeFetch, readProductRangeFetches } from './product-range-fetches';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './security/helpers';
import { createAppClient } from './test-client';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

const pageSchema = z.object({ results: z.array(z.object({ id: z.string(), seq: z.number(), deletedAt: z.string().nullable() })) });

interface ProductHome {
  entityType: ProductEntityType;
  tenant: TestTenant;
  plan: TestEntityHierarchyPlan;
}

/** Seeds the channels down to the product's home in the tenant's organization. */
const seedProductHome = async (entityType: ProductEntityType, tenant: TestTenant, label: string): Promise<ProductHome> => {
  const plan = toStrictHomePlan(
    buildTestEntityHierarchyPlan({ entityType, organizationId: tenant.organization.id, makeChannelId: () => generateId() }),
  );
  await seedEntityHierarchy(getMaintenanceDb('test setup'), plan, { tenantId: tenant.tenantId, createdBy: tenant.user.id, slugPrefix: label });
  return { entityType, tenant, plan };
};

/** Inserts a mocked row by the tenant's user in the plan's home; without a `seq` it takes the column's default, as a row the API writes does. */
const insertRow = ({ entityType, tenant, plan }: ProductHome, { seq, ...columns }: { id: string; seq?: number; deletedAt?: string }) => {
  const table = getEntityTable(entityType);
  // Audit users beyond createdBy are nulled: the mock's random ids reference no users rows.
  const { seq: _mockSeq, ...row } = buildInsertableProduct(
    entityType,
    {
      tenantId: tenant.tenantId,
      ...plan.channelIdColumns,
      createdBy: tenant.user.id,
      updatedBy: null,
      deletedBy: null,
      ...(hasPublishedAt(table) && { publishedAt: new Date().toISOString() }),
      ...columns,
    },
    columns.id,
  );
  // buildInsertableProduct returns a config-derived Record, so the insert type needs a cast.
  return getMaintenanceDb('test setup')
    .insert(table)
    .values({ ...row, ...(seq !== undefined && { seq }) } as typeof table.$inferInsert);
};

/** The seq-read contract each product list composes itself, held for every range fetch but a bound product's. */
describe('Product range fetches', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  const rangeFetches = (await readProductRangeFetches()).filter(({ entityType }) => !productBindingOf(entityType));

  // The query goes out unchecked, so an out-of-range one reaches the server's own rules.
  const listRows = async ({ path }: ProductRangeFetch, tenant: TestTenant, query: Record<string, string | number>) => {
    const url = path.replace('{tenantId}', tenant.tenantId).replace('{organizationId}', tenant.organization.id);
    const search = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]));
    const response = await baseApp.request(`${url}?${search}`, { headers: { ...defaultHeaders, Cookie: tenant.sessionCookie } });
    return { status: response.status, items: response.ok ? pageSchema.parse(await response.json()).results : [] };
  };

  describe.each(rangeFetches)('$operationId', (read) => {
    const ids = { seq10: generateId(), seq20: generateId(), seq30Deleted: generateId(), seq40: generateId(), seq50: generateId() };
    let home: ProductHome;
    const readRows = (query: Record<string, string | number>) => listRows(read, home.tenant, query);

    beforeAll(async () => {
      const label = `${read.entityType}-seq-reads`;
      home = await seedProductHome(read.entityType, await createTestTenant(call, label), label);

      // Insert order is descending seq, so a createdAt sort would not match seq order.
      await insertRow(home, { id: ids.seq50, seq: 50 });
      await insertRow(home, { id: ids.seq40, seq: 40 });
      await insertRow(home, { id: ids.seq30Deleted, seq: 30, deletedAt: daysAgo(1) });
      await insertRow(home, { id: ids.seq20, seq: 20 });
      await insertRow(home, { id: ids.seq10, seq: 10 });
    });

    afterAll(async () => await clearSecurityTestData());

    it('B1: range fetches are seq-ascending; a capped response is a clean prefix', async () => {
      // An orderBy param must NOT override seq ordering on range fetches
      const result = await readRows({ afterSeq: 0, untilSeq: 999999, maxPageSize: 2, orderBy: read.defaultOrderBy });

      expect(result.status).toBe(200);
      expect(result.items.map((row) => row.seq)).toEqual([10, 20]);
    });

    it('B2: range fetches include tombstones; normal reads never do', async () => {
      // Tombstones let client caches drop soft-deleted rows.
      const range = await readRows({ afterSeq: 0, untilSeq: 999999, maxPageSize: 100 });
      expect(range.items.map((row) => row.seq)).toEqual([10, 20, 30, 40, 50]);
      const tombstone = range.items.find((row) => row.seq === 30);
      expect(tombstone?.deletedAt).not.toBeNull();

      const normal = await readRows({ maxPageSize: 100 });
      expect(normal.items.some((row) => row.id === ids.seq30Deleted)).toBe(false);
    });

    it('B3: a page size above 1000 reads 1000; a negative one is rejected', async () => {
      expect((await readRows({ maxPageSize: 1001 })).status).toBe(200);
      // Validation failures are malformed requests: 400 via the app's defaultHook, never 403
      const result = await readRows({ maxPageSize: -1 });
      expect(result.status).toBe(400);
      expect(result.items).toEqual([]);
    });

    it('B4: a range excludes afterSeq and includes untilSeq (seq-filter OR-group regression)', async () => {
      const result = await readRows({ afterSeq: 10, untilSeq: 40, maxPageSize: 100 });

      expect(result.status).toBe(200);
      // Regression guard: the bounds must not join an OR'd search group as (seq > 10 OR seq <= 40).
      expect(result.items.map((row) => row.seq)).toEqual([20, 30, 40]);
    });

    it.runIf(read.queryNames.includes('channelId'))('B5: channelId narrows to the rows homed at or below that channel', async () => {
      const live = [10, 20, 40, 50];
      const seqs = async (channelId: string) => (await readRows({ channelId, maxPageSize: 100 })).items.map((row) => row.seq).sort((a, b) => a - b);

      // The organization covers every row, and so does each channel between it and the rows' home.
      expect(await seqs(home.tenant.organization.id)).toEqual(live);
      for (const channelId of Object.values(home.plan.channelIdColumns)) expect(await seqs(channelId)).toEqual(live);

      // A channel no row lives under is an empty page, not a refusal.
      const elsewhere = await readRows({ channelId: generateId(), maxPageSize: 100 });
      expect(elsewhere.status).toBe(200);
      expect(elsewhere.items).toEqual([]);
    });

    it.each([
      ['one bound', { afterSeq: 10 }],
      ['an empty range', { afterSeq: 40, untilSeq: 40 }],
      ['a search', { afterSeq: 10, untilSeq: 40, q: 'seq' }],
      ['a skip', { afterSeq: 10, untilSeq: 40, skip: 2 }],
      ['a page token', { afterSeq: 10, untilSeq: 40, pageToken: 'v1:a:b:c' }],
      ['a non-integer bound', { afterSeq: '10.5', untilSeq: 40 }],
      ['a start below the lowest safe integer', { afterSeq: '-9007199254740992', untilSeq: 40 }],
    ])('B6: a range fetch with %s is rejected', async (_, query) => {
      const result = await readRows(query);
      expect(result.status).toBe(400);
    });
  });

  // Rows the change stream never sequenced hold a seq of their own below 0; a reader built on range fetches alone must still find them.
  describe.each(rangeFetches)('$operationId of unsequenced rows', (read) => {
    let tenant: TestTenant;
    const unsequenced = [generateId(), generateId(), generateId()].sort();
    const unsequencedDeleted = generateId();
    const sequenced = { seq5: generateId(), seq7: generateId() };

    const readRange = async (query: Record<string, string | number>) => {
      const result = await listRows(read, tenant, { untilSeq: 999999, ...query });
      expect(result.status).toBe(200);
      return result.items;
    };

    beforeAll(async () => {
      const label = `${read.entityType}-unsequenced-reads`;
      tenant = await createTestTenant(call, label);
      const home = await seedProductHome(read.entityType, tenant, label);
      for (const id of unsequenced) await insertRow(home, { id });
      await insertRow(home, { id: unsequencedDeleted, deletedAt: daysAgo(1) });
      await insertRow(home, { id: sequenced.seq7, seq: 7 });
      await insertRow(home, { id: sequenced.seq5, seq: 5 });
    });

    afterAll(async () => await clearSecurityTestData());

    it('B7: from the lowest safe integer a range fetch answers the unsequenced rows first, then the sequenced ones', async () => {
      const rows = await readRange({ afterSeq: Number.MIN_SAFE_INTEGER, maxPageSize: 100 });
      const firstUnsequenced = rows.slice(0, 4);
      expect(firstUnsequenced.map(({ id }) => id).sort()).toEqual([...unsequenced, unsequencedDeleted].sort());
      expect(firstUnsequenced.every(({ seq }) => seq < 0)).toBe(true);
      expect(new Set(firstUnsequenced.map(({ seq }) => seq)).size).toBe(4);
      expect(rows.slice(4).map(({ id, seq }) => ({ id, seq }))).toEqual([
        { id: sequenced.seq5, seq: 5 },
        { id: sequenced.seq7, seq: 7 },
      ]);

      // A range from 0 starts after every unsequenced row: the sync engine's reads never return one.
      expect((await readRange({ afterSeq: 0, maxPageSize: 100 })).map(({ seq }) => seq)).toEqual([5, 7]);
    });

    it('B8: continuing after the last seq returned reads every row once, the page ends inside the unsequenced rows included', async () => {
      const listedIds: string[] = [];
      let afterSeq = Number.MIN_SAFE_INTEGER;
      for (let pages = 0; pages < 10; pages++) {
        const rows = await readRange({ afterSeq, maxPageSize: 2 });
        listedIds.push(...rows.map(({ id }) => id));
        const last = rows.at(-1);
        if (rows.length < 2 || !last) break;
        afterSeq = last.seq;
      }
      expect(listedIds).toHaveLength(6);
      expect(listedIds.toSorted()).toEqual([...unsequenced, unsequencedDeleted, ...Object.values(sequenced)].sort());
    });
  });
});

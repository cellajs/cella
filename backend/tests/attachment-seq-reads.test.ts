// review status:unreviewed

import { inArray } from 'drizzle-orm';
import { listAttachments } from 'sdk';
import type { TestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { buildInsertableProduct } from '#/mocks';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { defaultHeaders } from './fixtures';
import { cleanupEntityHierarchy, insertAttachmentIn, insertAttachmentRow, seedAttachmentHome } from './hierarchy-helpers';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './security/helpers';
import { createAppClient } from './test-client';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

const attachmentIds = { seq10: generateId(), seq20: generateId(), seq30Deleted: generateId(), seq40: generateId(), seq50: generateId() };

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

describe('Attachment range reads', async () => {
  const call = await createAppClient();
  let tenant: TestTenant;
  let plan: TestEntityHierarchyPlan;

  // The SDK sends requests unchecked, so an out-of-range query reaches the server's own rules.
  const readAttachments = async (query: Record<string, string | number>) => {
    const result = await call(listAttachments, {
      path: { organizationId: tenant.organization.id, tenantId: tenant.tenantId },
      query,
      headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
    });
    const data = result.data as { results: { id: string; seq: number; deletedAt: string | null }[] } | undefined;
    return { status: result.response.status, items: data?.results ?? [] };
  };

  beforeAll(async () => {
    tenant = await createTestTenant(call, 'attachment-seq-reads');

    plan = await seedAttachmentHome({ id: tenant.organization.id, tenantId: tenant.tenantId }, tenant.user.id);

    // Insert order is descending seq, so a createdAt sort would not match seq order.
    const makeRow = (id: string, seq: number, key: string, extra: Record<string, unknown> = {}) =>
      // Audit users beyond createdBy are nulled: the mock's random ids reference no users rows.
      buildInsertableProduct(
        'attachment',
        { id, tenantId: tenant.tenantId, ...plan.channelIdColumns, createdBy: tenant.user.id, updatedBy: null, deletedBy: null, seq, ...extra },
        key,
      );
    const rows = [
      makeRow(attachmentIds.seq50, 50, 'seq50'),
      makeRow(attachmentIds.seq40, 40, 'seq40'),
      makeRow(attachmentIds.seq30Deleted, 30, 'seq30', { deletedAt: daysAgo(1) }),
      makeRow(attachmentIds.seq20, 20, 'seq20'),
      makeRow(attachmentIds.seq10, 10, 'seq10'),
    ];
    for (const row of rows) {
      await insertAttachmentRow(row);
    }
  });

  afterAll(async () => {
    await db.delete(attachmentsTable).where(inArray(attachmentsTable.id, Object.values(attachmentIds)));
    await cleanupEntityHierarchy(db, plan);
    await clearSecurityTestData();
  });

  it('B1: range reads are seq-ascending; a capped response is a clean prefix', async () => {
    // An orderBy param must NOT override seq ordering on range reads
    const result = await readAttachments({ afterSeq: 0, untilSeq: 999999, maxPageSize: 2, orderBy: 'createdAt desc' });

    expect(result.status).toBe(200);
    expect(result.items.map((a) => a.seq)).toEqual([10, 20]);
  });

  it('B2: range reads include tombstones; normal reads never do', async () => {
    // Tombstones let client caches drop soft-deleted rows.
    const range = await readAttachments({ afterSeq: 0, untilSeq: 999999, maxPageSize: 100 });
    expect(range.items.map((a) => a.seq)).toEqual([10, 20, 30, 40, 50]);
    const tombstone = range.items.find((a) => a.seq === 30);
    expect(tombstone?.deletedAt).not.toBeNull();

    const normal = await readAttachments({ maxPageSize: 100 });
    expect(normal.items.some((a) => a.id === attachmentIds.seq30Deleted)).toBe(false);
  });

  it('B3: a page size above 1000 reads 1000; a negative one is rejected', async () => {
    expect((await readAttachments({ maxPageSize: 1001 })).status).toBe(200);
    // Validation failures are malformed requests: 400 via the app's defaultHook, never 403
    const result = await readAttachments({ maxPageSize: -1 });
    expect(result.status).toBe(400);
    expect(result.items).toEqual([]);
  });

  it('B4: a range excludes afterSeq and includes untilSeq (seq-filter OR-group regression)', async () => {
    const result = await readAttachments({ afterSeq: 10, untilSeq: 40, maxPageSize: 100 });

    expect(result.status).toBe(200);
    // Regression guard: the bounds must not join an OR'd search group as (seq > 10 OR seq <= 40).
    expect(result.items.map((a) => a.seq)).toEqual([20, 30, 40]);
  });

  it('B5: channelId narrows to the rows homed at or below that channel', async () => {
    const live = [10, 20, 40, 50];
    const seqs = async (channelId: string) =>
      (await readAttachments({ channelId, maxPageSize: 100, orderBy: 'createdAt' })).items.map((a) => a.seq).sort((a, b) => a - b);

    // The organization covers every row, and so does each channel between it and the rows' home.
    expect(await seqs(tenant.organization.id)).toEqual(live);
    for (const channelId of Object.values(plan.channelIdColumns)) expect(await seqs(channelId)).toEqual(live);

    // A channel no row lives under is an empty page, not a refusal.
    const elsewhere = await readAttachments({ channelId: generateId(), maxPageSize: 100 });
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
  ])('B6: a range read with %s is rejected', async (_, query) => {
    const result = await readAttachments(query);
    expect(result.status).toBe(400);
  });
});

// Rows the change stream never stamped hold a seq of their own below 0; a reader built on range reads alone must still find them.
describe('Attachment range reads of unstamped rows', async () => {
  const call = await createAppClient();
  let tenant: TestTenant;
  let plan: TestEntityHierarchyPlan;
  const unstamped = [generateId(), generateId(), generateId()].sort();
  const unstampedDeleted = generateId();
  const stamped = { seq5: generateId(), seq7: generateId() };

  const readRange = async (query: Record<string, string | number>) => {
    const result = await call(listAttachments, {
      path: { organizationId: tenant.organization.id, tenantId: tenant.tenantId },
      query: { untilSeq: 999999, ...query },
      headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
    });
    expect(result.response.status).toBe(200);
    return (result.data as { results: { id: string; seq: number }[] }).results;
  };

  beforeAll(async () => {
    tenant = await createTestTenant(call, 'attachment-unstamped-reads');
    plan = await seedAttachmentHome({ id: tenant.organization.id, tenantId: tenant.tenantId }, tenant.user.id);
    const columns = { tenantId: tenant.tenantId, createdBy: tenant.user.id };
    // Without a seq of its own the row takes the column's default, as a row the API writes does.
    const insertUnstamped = (id: string, extra: Record<string, unknown> = {}) => {
      const { seq: _seq, ...row } = buildInsertableProduct(
        'attachment',
        { id, ...columns, ...plan.channelIdColumns, updatedBy: null, deletedBy: null, ...extra },
        id,
      );
      return insertAttachmentRow(row);
    };
    for (const id of unstamped) await insertUnstamped(id);
    await insertUnstamped(unstampedDeleted, { deletedAt: daysAgo(1) });
    await insertAttachmentIn(plan, { id: stamped.seq7, ...columns, seq: 7 });
    await insertAttachmentIn(plan, { id: stamped.seq5, ...columns, seq: 5 });
  });

  afterAll(async () => {
    await db.delete(attachmentsTable).where(inArray(attachmentsTable.id, [...unstamped, unstampedDeleted, ...Object.values(stamped)]));
    await cleanupEntityHierarchy(db, plan);
    await clearSecurityTestData();
  });

  it('B7: from the lowest safe integer a range read answers the unstamped rows first, then the stamped ones', async () => {
    const rows = await readRange({ afterSeq: Number.MIN_SAFE_INTEGER, maxPageSize: 100 });
    const firstUnstamped = rows.slice(0, 4);
    expect(firstUnstamped.map(({ id }) => id).sort()).toEqual([...unstamped, unstampedDeleted].sort());
    expect(firstUnstamped.every(({ seq }) => seq < 0)).toBe(true);
    expect(new Set(firstUnstamped.map(({ seq }) => seq)).size).toBe(4);
    expect(rows.slice(4).map(({ id, seq }) => ({ id, seq }))).toEqual([
      { id: stamped.seq5, seq: 5 },
      { id: stamped.seq7, seq: 7 },
    ]);

    // A range from 0 starts after every unstamped row: the sync engine's reads never return one.
    expect((await readRange({ afterSeq: 0, maxPageSize: 100 })).map(({ seq }) => seq)).toEqual([5, 7]);
  });

  it('B8: continuing after the last seq returned reads every row once, the page ends inside the unstamped rows included', async () => {
    const read: string[] = [];
    let afterSeq = Number.MIN_SAFE_INTEGER;
    for (let pages = 0; pages < 10; pages++) {
      const rows = await readRange({ afterSeq, maxPageSize: 2 });
      read.push(...rows.map(({ id }) => id));
      const last = rows.at(-1);
      if (rows.length < 2 || !last) break;
      afterSeq = last.seq;
    }
    expect(read).toHaveLength(6);
    expect(read.toSorted()).toEqual([...unstamped, unstampedDeleted, ...Object.values(stamped)].sort());
  });
});

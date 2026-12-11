// review status:unreviewed

import { gzipSync } from 'node:zlib';
import type { ReadableLogRecord } from '@opentelemetry/sdk-logs';
import { appConfig, hierarchy } from 'shared';
import { createOtelSDK } from 'shared/telemetry/otel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { type AppCountsBody, budgetedText } from '#/modules/metrics/operations/app-counts-record';
import { adminRole, collectingLogExporter, defaultHeaders, memberRole } from './fixtures';
import { createOrganizationAdminUser, createTestOrganization, createTestUser } from './helpers';
import { clearSecurityTestData } from './security/helpers';
import { createAppClient } from './test-client';
import { emptyTables } from './test-utils';

const roles = hierarchy.getRoles('organization');
// The contract's order of types: the first product type, the channel types below the organization, the other products.
const [firstProduct, ...otherProducts] = appConfig.productEntityTypes;
const types = [firstProduct, ...appConfig.channelEntityTypes.filter((type) => type !== 'organization'), ...otherProducts];
const firstType = types[0];
const lastType = types[types.length - 1];
const column = (names: readonly string[], counts: Record<string, number>) => names.map((name) => counts[name] ?? 0);

/** The rules a monitor holds the body to: each name and id once, a whole count per name, the ids sorted. */
function expectMonitorShape({ roles, types, memberCounts, entityCounts, organizations }: AppCountsBody) {
  for (const names of [roles, types]) expect(new Set(names).size).toBe(names.length);
  expect(memberCounts).toHaveLength(roles.length);
  expect(entityCounts).toHaveLength(types.length);
  for (const [, , members, entities] of organizations) {
    expect(members).toHaveLength(roles.length);
    expect(entities).toHaveLength(types.length);
  }
  const counts = [...memberCounts, ...entityCounts, ...organizations.flatMap(([, , members, entities]) => [...members, ...entities])];
  expect(counts.every((count) => Number.isSafeInteger(count) && count >= 0)).toBe(true);
  const ids = organizations.map(([id]) => id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toEqual(ids.toSorted());
}

/**
 * The ask a monitor sends and the record it gets: the answers, the body's columns and order, the rule of which
 * organizations leave the app, and the budget that keeps a large app's record within a monitor's limits. The counter
 * rows stand in for CDC, which does not run here.
 */
describe('app counts', async () => {
  const call = await createAppClient();
  const { sendAppCounts } = await import('sdk');
  const records: ReadableLogRecord[] = [];
  let organizationIds: { first: string; second: string; empty: string; demo: string };

  beforeAll(async () => {
    await clearSecurityTestData();
    await emptyTables(['channel_counters']);
    const first = await createTestOrganization({ name: 'Noordkade Studio' });
    const second = await createTestOrganization({ name: 'Brugwachter' });
    const empty = await createTestOrganization({ name: 'Stille Kamer' });
    const demo = await createTestOrganization({ name: 'Demo' }, 'demo');
    organizationIds = { first: first.id, second: second.id, empty: empty.id, demo: demo.id };

    await createOrganizationAdminUser('counts-first@example.com', first.id, adminRole, first.tenantId);
    await createOrganizationAdminUser('counts-second@example.com', second.id, memberRole, second.tenantId);
    await createOrganizationAdminUser('counts-demo@example.com', demo.id, adminRole, demo.tenantId);
    await createTestUser('counts-loose@example.com');

    await db.insert(channelCountersTable).values([
      {
        channelKey: first.id,
        counts: {
          [`m:c:${adminRole}`]: 1,
          [`m:c:${memberRole}`]: 2,
          'm:c:total': 3,
          'm:c:pending': 4,
          [`e:c:${firstType}`]: 5,
          [`e:c:h:${firstType}`]: 5,
          [`e:f:${firstType}`]: 9,
          sequence: 9,
        },
      },
      { channelKey: second.id, counts: { [`m:c:${memberRole}`]: 1, 'm:c:total': 1, [`e:c:${lastType}`]: 2 } },
      { channelKey: demo.id, counts: { [`m:c:${adminRole}`]: 50, 'm:c:total': 50, [`e:c:${firstType}`]: 70 } },
    ]);
  });

  afterAll(async () => {
    await emptyTables(['channel_counters']);
    await clearSecurityTestData();
  });

  it('answers 409 while no counts exporter runs', async () => {
    const { response, error } = await call(sendAppCounts, { headers: defaultHeaders });
    expect(response.status).toBe(409);
    expect(error).toMatchObject({ type: 'telemetry_export_off' });
  });

  it('answers 202 and emits one record whose body a monitor reads, without a demo tenant’s organization', async () => {
    createOtelSDK({ service: { name: 'test-api' }, logRecordExporter: collectingLogExporter(records) }).start();
    const { response } = await call(sendAppCounts, { headers: defaultHeaders });
    expect(response.status).toBe(202);

    for (let tries = 0; tries < 50 && !records.length; tries++) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(records.map((record) => [record.eventName, record.severityText])).toEqual([['app.counts', 'info']]);
    const text = records[0].body;
    if (typeof text !== 'string') throw new Error('The record’s body is no text');
    const sorted = [organizationIds.first, organizationIds.second, organizationIds.empty].toSorted();
    const listed = {
      [organizationIds.first]: ['Noordkade Studio', { [adminRole]: 1, [memberRole]: 2 }, { [firstType]: 5 }],
      [organizationIds.second]: ['Brugwachter', { [memberRole]: 1 }, { [lastType]: 2 }],
      [organizationIds.empty]: ['Stille Kamer', {}, {}],
    } as const;
    const sent: AppCountsBody = JSON.parse(text);
    expect(sent).toEqual({
      // The demo's account counts in no total; an account in no tenant does.
      userCount: 3,
      organizationCount: 3,
      roles,
      types,
      memberCounts: column(roles, { [adminRole]: 1, [memberRole]: 3 }),
      entityCounts: column(types, { [firstType]: 5, [lastType]: 2 }),
      organizations: sorted.map((id) => [id, listed[id][0], column(roles, listed[id][1]), column(types, listed[id][2])]),
    });
    expect(text).not.toContain(organizationIds.demo);
    expectMonitorShape(sent);
  });

  it('answers 429 with Retry-After to a second ask within 10 minutes', async () => {
    const { response } = await call(sendAppCounts, { headers: defaultHeaders });
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(500);
  });

  it('cuts names, then leaves out the smallest organizations, until the text fits its budget', async () => {
    // A pseudo-random sequence: names and counts that gzip cannot shrink much.
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % below;
    };
    const ideographs = () => Array.from({ length: 255 }, () => String.fromCodePoint(0x4e00 + random(0x5000))).join('');
    // Each organization outweighs the ones before it: its counts grow with its index.
    const countsOf = (length: number, index: number) => Array.from({ length }, () => index * 10_000_000_000 + random(1_000_000_000));
    const body: AppCountsBody = {
      userCount: 90_000,
      organizationCount: 6000,
      roles: Array.from({ length: 16 }, (_, index) => `role${index}`),
      types: Array.from({ length: 32 }, (_, index) => `type${index}`),
      memberCounts: Array(16).fill(1),
      entityCounts: Array(32).fill(1),
      organizations: Array.from({ length: 6000 }, (_, index) => [
        `org-${String(index).padStart(5, '0')}`,
        ideographs(),
        countsOf(16, index),
        countsOf(32, index),
      ]),
    };
    const text = await budgetedText(body);

    const escaped = JSON.stringify(text);
    expect(Buffer.byteLength(escaped)).toBeLessThanOrEqual(3 * 1024 * 1024);
    expect(gzipSync(escaped).length).toBeLessThanOrEqual(900 * 1024);
    const sent: AppCountsBody = JSON.parse(text);
    expect(sent).toMatchObject({ userCount: 90_000, organizationCount: 6000 });
    const ids = sent.organizations.map(([id]) => id);
    expect(ids.length).toBeGreaterThan(500);
    expect(ids.length).toBeLessThan(6000);
    // The largest stay: the list keeps the last indexes.
    expect(ids[0]).toBe(`org-${String(6000 - ids.length).padStart(5, '0')}`);
    expect(sent.organizations.every(([, name]) => [...name].length === 64)).toBe(true);
    expectMonitorShape(sent);
  });
});

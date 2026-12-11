import { gunzipSync } from 'node:zlib';
import { appConfig, hierarchy } from 'shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { countAppForPost, postAppCounts } from '#/modules/metrics/operations/post-app-counts';
import { log } from '#/utils/logger';
import { adminRole, memberRole } from './fixtures';
import { createOrganizationAdminUser, createTestOrganization, createTestUser } from './helpers';
import { clearSecurityTestData } from './security/helpers';
import { emptyTables } from './test-utils';

const roles = hierarchy.getRoles('organization');
// The contract's order of types: the first product type, the channel types below the organization, the other products.
const [firstProduct, ...otherProducts] = appConfig.productEntityTypes;
const types = [firstProduct, ...appConfig.channelEntityTypes.filter((type) => type !== 'organization'), ...otherProducts];
const firstType = types[0];
const lastType = types[types.length - 1];

/**
 * The body the jobs service posts to a monitor: a receiver reads its fields, its order of roles and types and its
 * rule of which organizations leave the app. The counter rows stand in for CDC, which does not run here.
 */
describe('app counts post', () => {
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

  it('counts the organizations of counted tenants into the body a monitor reads', async () => {
    const body = await countAppForPost();
    expect(body).toEqual({
      environment: appConfig.mode,
      // The demo's account counts in no total; an account in no tenant does.
      userCount: 3,
      organizationCount: 3,
      memberCounts: { ...Object.fromEntries(roles.map((role) => [role, 0])), [adminRole]: 1, [memberRole]: 3 },
      entityCounts: types.map((type) => ({ type, count: (type === firstType ? 5 : 0) + (type === lastType ? 2 : 0) })),
      organizations: [
        { id: organizationIds.first, name: 'Noordkade Studio', memberCounts: { [adminRole]: 1, [memberRole]: 2 }, entityCounts: { [firstType]: 5 } },
        { id: organizationIds.second, name: 'Brugwachter', memberCounts: { [memberRole]: 1 }, entityCounts: { [lastType]: 2 } },
        { id: organizationIds.empty, name: 'Stille Kamer', memberCounts: {}, entityCounts: {} },
      ],
    });
    expect(Object.keys(body.memberCounts)).toEqual(roles);
  });

  it("must not send a demo tenant's organization or its counts", async () => {
    const sent = JSON.stringify(await countAppForPost());
    expect(sent).not.toContain(organizationIds.demo);
    expect(sent).not.toContain('Demo');
  });

  it('posts gzipped JSON with the bearer key, and logs a refusal without the key and without throwing', async () => {
    const answer = new Response(JSON.stringify({ type: 'invalid_counts', detail: 'organizations[0].name is too long.' }), { status: 400 });
    vi.mocked(fetch).mockResolvedValueOnce(answer);
    const warn = vi.spyOn(log, 'warn');

    await expect(postAppCounts({ url: 'http://localhost:4999/counts', key: 'counts-test-key' })).resolves.toBeUndefined();

    const [url, init] = vi.mocked(fetch).mock.calls.at(-1) ?? [];
    expect(url).toBe('http://localhost:4999/counts');
    expect(init?.headers).toEqual({ authorization: 'Bearer counts-test-key', 'content-type': 'application/json', 'content-encoding': 'gzip' });
    if (!(init?.body instanceof Uint8Array)) throw new Error('The post sent no bytes');
    expect(JSON.parse(gunzipSync(init.body).toString())).toEqual(await countAppForPost());
    expect(warn).toHaveBeenCalledWith('App counts: the post was refused', { status: 400, detail: 'organizations[0].name is too long.' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('counts-test-key');
    warn.mockRestore();
  });
});

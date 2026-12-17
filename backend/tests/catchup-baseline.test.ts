// review:unreviewed

import { inArray } from 'drizzle-orm';
import { catchUpMyStream } from 'sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { defaultHeaders } from './fixtures';
import { createTestOrganization, maintenanceDb } from './helpers';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './security/helpers';
import { createAppClient, dataOf } from './test-client';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

describe('Catchup (lane-driven, sequence)', async () => {
  const call = await createAppClient();
  let tenant: TestTenant;
  /** An organization in another tenant, with numbers of its own, that the caller has no part in. */
  let otherOrgId: string;

  beforeAll(async () => {
    tenant = await createTestTenant(call, 'catchup-baseline');
    otherOrgId = (await createTestOrganization()).id;
    await maintenanceDb
      .insert(channelCountersTable)
      .values({ channelKey: otherOrgId, counts: { sequence: 9, 'e:f:attachment': 7, 'e:c:attachment': 3 } });

    const counts = {
      sequence: 50,
      's:membership.changed': 3,
      's:channel.deleted': 2,
      'e:f:attachment': 42,
      'e:c:attachment': 15,
      'e:c:h:attachment': 12,
      'm:c:admin': 1,
    };
    await maintenanceDb
      .insert(channelCountersTable)
      .values({ channelKey: tenant.organization.id, counts })
      .onConflictDoUpdate({ target: channelCountersTable.channelKey, set: { counts } });
  });

  afterAll(async () => {
    await maintenanceDb.delete(channelCountersTable).where(inArray(channelCountersTable.channelKey, [tenant.organization.id, otherOrgId]));
    await clearSecurityTestData();
  });

  it('returns the counter of each counted signal by its type, also to a body without lanes', async () => {
    const result = await call(catchUpMyStream, { body: {}, headers: { ...defaultHeaders, Cookie: tenant.sessionCookie } });

    expect(result.response.status).toBe(200);
    const { organizations } = dataOf(result);

    const summary = organizations[tenant.organization.id];
    expect(summary).toBeDefined();
    // By signal type, so the client's catchup and an app's handler read the same entry.
    expect(summary.signals).toEqual({ 'membership.changed': 3, 'channel.deleted': 2 });
    // The sequence value itself is not exposed on the wire (clients never read it).
    expect(summary).not.toHaveProperty('entitySeqs');
  });

  it('answers an org lane with its frontier (org member, unconditional read)', async () => {
    const orgId = tenant.organization.id;
    const result = await call(catchUpMyStream, {
      body: { lanes: [{ organizationId: orgId, productType: 'attachment', cursor: 40 }] },
      headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
    });

    expect(result.response.status).toBe(200);
    const { lanes } = dataOf(result);
    expect(lanes).toEqual([{ organizationId: orgId, productType: 'attachment', status: 'ok', frontier: 42 }]);
  });

  it('answers a lane on an org the caller is no part of, without leaking numbers', async () => {
    const orgId = tenant.organization.id;
    const result = await call(catchUpMyStream, {
      body: {
        lanes: [
          { organizationId: otherOrgId, productType: 'attachment', cursor: 0 },
          { organizationId: orgId, productType: 'attachment', cursor: 42 },
        ],
      },
      headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
    });

    expect(result.response.status).toBe(200);
    const { lanes } = dataOf(result);
    // The exact non-'ok' status is app-dependent; the shared guarantee is: not 'ok', no numbers.
    expect(lanes!.map((lane) => lane.organizationId)).toEqual([otherOrgId, orgId]);
    expect(lanes![0].status).not.toBe('ok');
    expect(lanes![1].status).toBe('ok');
    expect(lanes![0].frontier).toBeUndefined();
  });
});

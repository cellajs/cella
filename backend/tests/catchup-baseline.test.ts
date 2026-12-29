// review:unreviewed

import { inArray } from 'drizzle-orm';
import { catchUpMyStream } from 'sdk';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { defaultHeaders } from './fixtures';
import { createTestOrganization, maintenanceDb } from './helpers';
import { cleanupEntityHierarchy, joinAttachmentHome, seedAttachmentHome } from './hierarchy-helpers';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestTenant } from './security/helpers';
import { createAppClient, dataOf } from './test-client';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

describe('Catchup (lane-driven, sequence)', async () => {
  assumeMemberAttachmentPolicy({ read: 'own' });
  const call = await createAppClient();
  let tenant: TestTenant;
  /** An organization in another tenant, with numbers of its own, that the caller has no part in. */
  let otherOrgId: string;

  beforeAll(async () => {
    tenant = await createTestTenant('catchup-baseline');
    otherOrgId = (await createTestOrganization()).id;
    await maintenanceDb
      .insert(channelCountersTable)
      .values({ channelId: otherOrgId, counts: { sequence: 9, 'e:f:attachment': 7, 'e:c:attachment': 3 } });

    const counts = {
      sequence: 50,
      generation: 7,
      's:membership.changed': 3,
      's:channel.deleted': 2,
      'e:f:attachment': 42,
      'e:m:attachment': 41,
      'e:c:attachment': 15,
      'e:c:h:attachment': 12,
      'm:c:admin': 1,
    };
    await maintenanceDb
      .insert(channelCountersTable)
      .values({ channelId: tenant.organization.id, counts })
      .onConflictDoUpdate({ target: channelCountersTable.channelId, set: { counts } });
  });

  afterAll(async () => {
    await maintenanceDb.delete(channelCountersTable).where(inArray(channelCountersTable.channelId, [tenant.organization.id, otherOrgId]));
    await clearSecurityTestData();
  });

  it('returns the counter of each durable signal by its type, also to a body without lanes', async () => {
    const result = await call(catchUpMyStream, { body: {}, headers: { ...defaultHeaders, Cookie: tenant.sessionCookie } });

    expect(result.response.status).toBe(200);
    const { organizations } = dataOf(result);

    const summary = organizations[tenant.organization.id];
    expect(summary).toBeDefined();
    // By signal type, so the client's catchup and an app's handler read the same entry.
    expect(summary.signals).toEqual({ 'membership.changed': 3, 'channel.deleted': 2 });
    expect(summary.generation).toBe(7);
    // The sequence value itself is not exposed on the wire (clients never read it).
    expect(summary).not.toHaveProperty('entitySeqs');
  });

  it('returns the frontier to every reader, and the last move only to one a move can take a row from', async () => {
    const { organization, user, sessionCookie } = tenant;
    // A member reads only the attachments it created: another member's rows stand in for a channel the caller is not in.
    const member = await createOrgUser(organization.id, 'catchup-member');
    const plan = await seedAttachmentHome(organization, user.id);
    onTestFinished(() => cleanupEntityHierarchy(maintenanceDb, plan));
    await joinAttachmentHome(organization, plan, member.id);

    const lanesOf = async (cookie: string) => {
      const body = { lanes: [{ organizationId: organization.id, productType: 'attachment' as const, cursor: 40 }] };
      return dataOf(await call(catchUpMyStream, { body, headers: { ...defaultHeaders, Cookie: cookie } })).lanes;
    };

    const lane = { organizationId: organization.id, productType: 'attachment', frontier: 42 };
    expect(await lanesOf(sessionCookie)).toEqual([lane]);
    expect(await lanesOf(member.sessionCookie)).toEqual([{ ...lane, lastMoveSeq: 41 }]);
  });

  it('leaves out a lane on an org the caller is no part of', async () => {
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
    expect(lanes!.map((lane) => lane.organizationId)).toEqual([orgId]);
  });
});

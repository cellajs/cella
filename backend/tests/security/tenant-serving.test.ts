// review:unreviewed

import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { catchUpMyStream, getUploadToken, listMyInvitations, listOrganizations, listUsers } from 'sdk';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { activityBus } from '#/lib/activity-bus';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { mockActivity } from '#/modules/activities/activities-mocks';
import { closeStaleStreams } from '#/modules/entities/operations/stream-session-recheck';
import { organizationTopic, streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { adminRole, defaultHeaders, memberRole, overrideConfig } from '../fixtures';
import { createOrganizationAdminUser, createTestUser, insertTestSession } from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { assumeMembersReadPeople } from '../members-read-people';
import { createAppClient, dataOf } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';
import { asSession, cancelOpenStreams, expectClosedWith, expectStillOpen, openStream } from './session-helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });
// An upload token needs uploads on, and an app's config may turn them off.
overrideConfig(appConfig.has, { uploads: true });
assumeMembersReadPeople();

const hour = 60 * 60 * 1000;

/** A suspended tenant or an ended demo drops out of a signed-in member's user-level reads at once. */
describe('A tenant that no longer serves its members', async () => {
  const call = await createAppClient();

  afterEach(async () => {
    await cancelOpenStreams();
    await clearDatabase();
  });

  const seedAcme = async (tenant: Partial<typeof tenantsTable.$inferInsert> = {}) => {
    const label = nanoid(6).toLowerCase();
    const id = generateId();
    await db.insert(tenantsTable).values({ ...tenant, id });
    const [organization] = await db
      .insert(organizationsTable)
      .values({ ...mockOrganization(), id })
      .returning();
    const ben = await createOrganizationAdminUser(`ben-${label}@acme.example`, organization.id, adminRole);
    const colleague = await createOrganizationAdminUser(`colleague-${label}@acme.example`, organization.id, memberRole);
    const cas = await createTestUser(`cas-${label}@elsewhere.example`);
    await createInvitation({ organization, email: cas.email, createdBy: ben.id, userId: cas.id });
    return { organization, ben, colleague, cas };
  };

  /** What Ben's and Cas's user-level reads hold of Acme. */
  const whatTheySee = async ({ organization, ben, colleague, cas }: Awaited<ReturnType<typeof seedAcme>>) => {
    const { id, cookie } = await insertTestSession(ben);
    const session = asSession(id, cookie);
    const casHeaders = { ...defaultHeaders, Cookie: (await insertTestSession(cas)).cookie };

    const people = await call(listUsers, { query: { q: colleague.email }, headers: session.headers });
    const organizations = await call(listOrganizations, { query: { include: 'counts' }, headers: session.headers });
    const invitations = await call(listMyInvitations, { headers: casHeaders });
    const uploadToken = await call(getUploadToken, {
      query: { templateId: 'attachment', organizationId: organization.id },
      headers: session.headers,
    });
    await openStream(ben.id, session);
    const catchup = await call(catchUpMyStream, { body: { lanes: [] }, headers: session.headers });

    return {
      people: dataOf(people).results.map((user) => user.id),
      organizations: dataOf(organizations).results.map((org) => org.id),
      invitations: dataOf(invitations).results.map(({ entity }) => entity.id),
      uploadToken: uploadToken.response.status,
      streamTopic: streamSubscriberManager.getByTopic(organizationTopic(organization.id)).some((s) => s.sessionId === id),
      catchup: organization.id in dataOf(catchup).organizations,
    };
  };

  const servedAcme = (acme: Awaited<ReturnType<typeof seedAcme>>) => ({
    people: [acme.colleague.id],
    organizations: [acme.organization.id],
    invitations: [acme.organization.id],
    uploadToken: 200,
    streamTopic: true,
    catchup: true,
  });

  const nothingOfAcme = { people: [], organizations: [], invitations: [], uploadToken: 404, streamTopic: false, catchup: false };

  it('must show nothing of a suspended tenant on user-level reads, and everything while it is active (positive control)', async () => {
    const acme = await seedAcme();
    expect(await whatTheySee(acme)).toEqual(servedAcme(acme));

    await db.update(tenantsTable).set({ status: 'suspended' }).where(eq(tenantsTable.id, acme.organization.id));
    invalidateCache.tenant(acme.organization.id);
    expect(await whatTheySee(acme)).toEqual(nothingOfAcme);
  });

  it('must show nothing of a demo past its end, with no write to the tenant', async () => {
    const acme = await seedAcme({ kind: 'demo', expiresAt: new Date(Date.now() + hour).toISOString() });
    expect(await whatTheySee(acme)).toEqual(servedAcme(acme));

    // Only the clock moves: no status write, no cache invalidation.
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(Date.now() + 2 * hour);
    expect(await whatTheySee(acme)).toEqual(nothingOfAcme);
  });

  // The jobs service ends tenants too: only CDC tells this process.
  it('must close a stream on a tenant another process suspended once CDC reports the change', async () => {
    const [acme, other] = [await seedAcme(), await seedAcme()];
    const streamOf = async ({ ben }: typeof acme) => {
      const { id, cookie } = await insertTestSession(ben);
      return openStream(ben.id, asSession(id, cookie));
    };
    const [acmeStream, otherStream] = [await streamOf(acme), await streamOf(other)];
    const cdcReports = ({ organization: { id } }: typeof acme) => {
      const change = { type: 'tenant.updated', action: 'update', entityType: null, resourceType: 'tenant' } as const;
      const activity = { ...mockActivity(id), ...change, tableName: 'tenants', subjectId: id, organizationId: id };
      activityBus.emit({ ...activity, requestId: undefined, rowData: { id }, rows: null });
    };

    await db.update(tenantsTable).set({ status: 'suspended' }).where(eq(tenantsTable.id, acme.organization.id));
    cdcReports(other);
    cdcReports(acme);

    await expectClosedWith(acmeStream, 'reconnect');
    // Positive control: a changed tenant that still serves keeps its streams.
    expectStillOpen(other.ben.id, otherStream);
  });

  // A stream registers its topics once: a demo that ends by the clock writes nothing that could close it.
  it("must close a stream registered on a demo at the first recheck past the demo's end", async () => {
    const acme = await seedAcme({ kind: 'demo', expiresAt: new Date(Date.now() + hour).toISOString() });
    const { id, cookie } = await insertTestSession(acme.ben);
    const stream = await openStream(acme.ben.id, asSession(id, cookie));

    // Positive control: before the demo's end, the recheck leaves the stream open.
    await closeStaleStreams(streamSubscriberManager.all());
    expectStillOpen(acme.ben.id, stream);

    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(Date.now() + 2 * hour);
    await closeStaleStreams(streamSubscriberManager.all());
    await expectClosedWith(stream, 'reconnect');
  });
});

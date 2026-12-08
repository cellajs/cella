import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { catchUpMyStream, getUploadToken, listMyInvitations, listOrganizations, listUsers } from 'sdk';
import { appConfig } from 'shared';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { recheckStreamSessions } from '#/modules/entities/operations/stream-session-recheck';
import { organizationTopic, streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import type { StreamCatchupResponse } from '#/schemas';
import { adminRole, defaultHeaders, memberRole, overrideConfig } from '../fixtures';
import { createOrganizationAdminUser, createTestUser, insertTestSession } from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { assumeMembersReadPeople } from '../members-read-people';
import { createAppClient } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';
import { asSession, cancelOpenStreams, expectClosedWith, expectStillOpen, openStream } from './session-helpers';

setTestConfig({ enabledAuthStrategies: ['passkey'] });
// An upload token needs uploads on, and an app's config may turn them off.
overrideConfig(appConfig.has, { uploads: true });
assumeMembersReadPeople();

const hour = 60 * 60 * 1000;

/**
 * The operator suspends Acme, or Acme's demo runs out, while Ben is signed in. Acme's own routes refuse him in
 * tenantGuard; his user-level reads must leave Acme out just as fast, and the demo's end must need no write.
 */
describe('A tenant that no longer serves its members', async () => {
  const call = await createAppClient();

  afterEach(async () => {
    await cancelOpenStreams();
    await clearDatabase();
  });

  /** Acme with Ben (its admin) and a colleague, and an invitation bound to Cas. */
  const seedAcme = async (tenant: Partial<typeof tenantsTable.$inferInsert> = {}) => {
    const label = nanoid(6).toLowerCase();
    const [{ id: tenantId }] = await db
      .insert(tenantsTable)
      .values({ name: 'Acme', ...tenant })
      .returning();
    const [organization] = await db
      .insert(organizationsTable)
      .values({ ...mockOrganization(), tenantId })
      .returning();
    const ben = await createOrganizationAdminUser(`ben-${label}@acme.example`, organization.id, adminRole, tenantId);
    const colleague = await createOrganizationAdminUser(`colleague-${label}@acme.example`, organization.id, memberRole, tenantId);
    const cas = await createTestUser(`cas-${label}@elsewhere.example`);
    await createInvitation({ organization, email: cas.email, createdBy: ben.id, boundTo: cas.id });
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
    const catchup = await call(catchUpMyStream, { body: { views: [] }, headers: session.headers });

    return {
      people: (people.data as { results: { id: string }[] }).results.map((user) => user.id),
      organizations: (organizations.data as { results: { id: string }[] }).results.map((org) => org.id),
      invitations: (invitations.data as { results: { entity: { id: string } }[] }).results.map(({ entity }) => entity.id),
      uploadToken: uploadToken.response.status,
      streamTopic: streamSubscriberManager.getByTopic(organizationTopic(organization.id)).some((s) => s.sessionId === id),
      catchup: organization.id in (catchup.data as StreamCatchupResponse).organizations,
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

    await db.update(tenantsTable).set({ status: 'suspended' }).where(eq(tenantsTable.id, acme.organization.tenantId));
    invalidateCache.tenant(acme.organization.tenantId);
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

  // A stream registers its topics once: a demo that ends by the clock writes nothing that could close it.
  it("must close a stream registered on a demo at the first recheck past the demo's end", async () => {
    const acme = await seedAcme({ kind: 'demo', expiresAt: new Date(Date.now() + hour).toISOString() });
    const { id, cookie } = await insertTestSession(acme.ben);
    const stream = await openStream(acme.ben.id, asSession(id, cookie));

    // Positive control: before its end the demo admits the session, and the recheck leaves the stream open.
    await recheckStreamSessions();
    expectStillOpen(acme.ben.id, stream);

    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(Date.now() + 2 * hour);
    await recheckStreamSessions();
    await expectClosedWith(stream, 'access_changed');
  });
});

import { and, eq } from 'drizzle-orm';
import { batchDeleteMembers } from 'sdk';
import { appConfig, hierarchy } from 'shared';
import { liveRowColumns } from 'shared/testing/unbound-columns';
import { generateId } from 'shared/utils/entity-id';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { activityBus } from '#/lib/activity-bus';
import { maxPendingStreamBytes } from '#/modules/entities/stream/helpers';
import { streamSubscriberManager, userTopic } from '#/modules/entities/stream/subscriber-manager';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { adminRole, defaultHeaders } from '../fixtures';
import { createTestOrganization } from '../helpers';
import { joinAttachmentHome, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { clearSecurityTestData, createOrgUser } from './helpers';
import { cancelOpenStreams, expectClosedWith, expectReleased, insertSession, openStream, openUnreadStream, readStream } from './session-helpers';

const gate = vi.hoisted(() => ({ held: null as Promise<void> | null, entered: 0 }));

// Holds a connect between its guard and its registration, where a membership event reaches no subscriber of it.
vi.mock('#/modules/entities/stream/helpers', async (importOriginal) => {
  const original = await importOriginal<typeof import('#/modules/entities/stream/helpers')>();
  return {
    ...original,
    writeOffset: async (...args: Parameters<typeof original.writeOffset>) => {
      gate.entered++;
      await gate.held;
      return original.writeOffset(...args);
    },
  };
});

afterEach(async () => {
  await cancelOpenStreams();
  await clearSecurityTestData();
});

/** A deleted attachment of the organization, as the CDC worker delivers it: one frame per reader, no notification. */
const emitAttachmentDeleted = (org: { id: string; tenantId: string }, authorId: string, home: Record<string, string | null>) => {
  const id = generateId();
  // A row names each of its ancestors, null where it is homed above them: the stream reads them to route a frame
  const ancestorColumns = Object.fromEntries(hierarchy.getOrderedAncestors('attachment').map((type) => [appConfig.entityIdColumnKeys[type], null]));
  activityBus.emit({
    id: generateId(),
    type: 'attachment.deleted',
    action: 'delete',
    entityType: 'attachment',
    resourceType: null,
    tableName: 'attachments',
    subjectId: id,
    tenantId: org.tenantId,
    organizationId: org.id,
    rowData: null,
    rows: [
      {
        rowData: {
          ...ancestorColumns,
          ...liveRowColumns('attachment'),
          id,
          organizationId: org.id,
          tenantId: org.tenantId,
          createdBy: authorId,
          ...home,
        },
      },
    ],
    trace: null,
    stx: null,
  } as never);
};

const changesOf = (stream: { events: { event: string; data: string }[] }) => stream.events.filter((e) => e.event === 'change');

/** The rows of every change frame a stream received. */
const changedRowsOf = (stream: { events: { event: string; data: string }[] }) => changesOf(stream).flatMap((e) => JSON.parse(e.data).rows);

/**
 * A stream holds what its client may read while the client reads it. A client that stops reading, or a connect that
 * crosses its user's removal, must not keep the server's memory or the organization's frames.
 */
describe('The stream lets go of what its client cannot hold', async () => {
  const call = await createAppClient();

  it('must not let a stalled stream hold more than the pending-bytes ceiling', async () => {
    const org = await createTestOrganization();
    const [stalled, reader] = [await createOrgUser(call, org.tenantId, org.id, 'stalled'), await createOrgUser(call, org.tenantId, org.id, 'reader')];
    // An app may home attachments below the organization: a frame reaches only the readers of that home
    const plan = await seedAttachmentHome(org, reader.id);
    await joinAttachmentHome(org, plan, stalled.id);
    await joinAttachmentHome(org, plan, reader.id);
    const stalledStream = await openUnreadStream(stalled.id, await insertSession(stalled));
    const readerStream = await openStream(reader.id, await insertSession(reader));

    // Twice the ceiling in rows of at least 70 bytes, a few to a tick, as CDC messages arrive. Held, they go 20 to a frame.
    const changes = Math.ceil((2 * maxPendingStreamBytes) / 70);
    for (let i = 1; i <= changes; i++) {
      emitAttachmentDeleted(org, reader.id, plan.channelIdColumns);
      if (i % 10 === 0) await new Promise(setImmediate);
    }

    await expectReleased(stalled.id, stalledStream);
    await vi.waitFor(() => expect(changedRowsOf(readerStream)).toHaveLength(changes));
  });

  it("must not keep a removed member's stream that connected across the removal", async () => {
    const org = await createTestOrganization();
    const admin = await createOrgUser(call, org.tenantId, org.id, 'race-admin', adminRole);
    const removed = await createOrgUser(call, org.tenantId, org.id, 'race-removed');
    const plan = await seedAttachmentHome(org, admin.id);
    const adminStream = await openStream(admin.id, await insertSession(admin));

    // The member's connect passes its guard with the membership, then holds before it registers.
    let release = () => {};
    gate.held = new Promise((resolve) => {
      release = resolve;
    });
    const entered = gate.entered;
    const removedSession = await insertSession(removed);
    const { baseApp } = await import('#/routes');
    const connecting = baseApp.request('http://localhost/me/stream', { headers: removedSession.headers });
    await vi.waitFor(() => expect(gate.entered).toBe(entered + 1));

    // The admin removes the member, and CDC delivers the delete while the connect holds.
    const [membership] = await db
      .select()
      .from(membershipsTable)
      .where(and(eq(membershipsTable.userId, removed.id), eq(membershipsTable.organizationId, org.id)));
    const deleted = await call(batchDeleteMembers, {
      path: { tenantId: org.tenantId, organizationId: org.id },
      query: { channelId: org.id, channelType: 'organization' },
      body: { ids: [removed.id] },
      headers: { ...defaultHeaders, Cookie: admin.sessionCookie },
    });
    expect(deleted.response.status).toBe(200);
    activityBus.emit({
      id: generateId(),
      type: 'membership.deleted',
      action: 'delete',
      resourceType: 'membership',
      entityType: null,
      tableName: 'memberships',
      subjectId: membership.id,
      tenantId: org.tenantId,
      organizationId: org.id,
      rowData: membership,
      rows: null,
      trace: null,
      stx: null,
    } as never);

    gate.held = null;
    release();
    const response = await connecting;
    expect(response.status).toBe(200);
    const removedStream = readStream(response, removedSession.id);
    await expectClosedWith(removedStream, 'access_changed');

    // The organization's next change reaches its admin only.
    emitAttachmentDeleted(org, admin.id, plan.channelIdColumns);
    await vi.waitFor(() => expect(changesOf(adminStream).length).toBe(1));
    expect(changesOf(removedStream)).toEqual([]);
  });

  it('must not keep the stream of a client that left before it opened', async () => {
    const org = await createTestOrganization();
    const leaver = await createOrgUser(call, org.tenantId, org.id, 'leaver');
    const session = await insertSession(leaver);

    // The connect holds before its first write while its client leaves: node-server cancels the body of a closed socket.
    let release = () => {};
    gate.held = new Promise((resolve) => {
      release = resolve;
    });
    const { baseApp } = await import('#/routes');
    const response = await baseApp.request('http://localhost/me/stream', { headers: session.headers });
    await response.body?.cancel();
    gate.held = null;
    release();

    await new Promise(setImmediate);
    expect(streamSubscriberManager.getByTopic(userTopic(leaver.id)).length).toBe(0);
  });
});

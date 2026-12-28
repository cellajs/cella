// review:unreviewed

import { and, eq } from 'drizzle-orm';
import { entityIdColumnKey, hierarchy } from 'shared';
import { existingRowColumns } from 'shared/testing/existing-row-columns';
import { generateId } from 'shared/utils/entity-id';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { activityBus } from '#/lib/activity-bus';
import { maxPendingStreamBytes } from '#/modules/entities/stream/frames';
import { streamSubscriberManager, userTopic } from '#/modules/entities/stream/subscriber-manager';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { streamChangeSchema } from '#/schemas/stream-schemas';
import { adminRole } from '../fixtures';
import { createTestOrganization } from '../helpers';
import { joinAttachmentHome, seedAttachmentHome } from '../hierarchy-helpers';
import { clearSecurityTestData, createOrgUser } from './helpers';
import { cancelOpenStreams, expectClosedWith, expectReleased, insertSession, openStream, openUnreadStream, readStream } from './session-helpers';

const gate = vi.hoisted(() => ({ held: null as Promise<void> | null, entered: 0 }));

// Holds a connect before `offset`: the memberships its guard read are older than a removal in that gap.
vi.mock('#/modules/entities/stream/frames', async (importOriginal) => {
  const original = await importOriginal<typeof import('#/modules/entities/stream/frames')>();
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

/** Emits an attachment delete the way CDC does: one frame per reader, no notification. */
const emitAttachmentDeleted = (org: { id: string }, authorId: string, home: Record<string, string | null>) => {
  const id = generateId();
  // The stream routes a frame by the row's ancestor columns, null for an ancestor below the row's home
  const ancestorColumns = Object.fromEntries(hierarchy.getOrderedAncestors('attachment').map((type) => [entityIdColumnKey(type), null]));
  activityBus.emit({
    id: generateId(),
    type: 'attachment.deleted',
    action: 'delete',
    entityType: 'attachment',
    resourceType: null,
    tableName: 'attachments',
    subjectId: id,
    organizationId: org.id,
    rowData: null,
    rows: [
      {
        rowData: {
          ...ancestorColumns,
          ...existingRowColumns('attachment'),
          id,
          organizationId: org.id,
          createdBy: authorId,
          ...home,
        },
      },
    ],
    trace: null,
  } as never);
};

const changesOf = (stream: { events: { event: string; data: string }[] }) => stream.events.filter((e) => e.event === 'change');

const changedRowsOf = (stream: { events: { event: string; data: string }[] }) =>
  changesOf(stream).flatMap((e) => streamChangeSchema.parse(JSON.parse(e.data)).rows ?? []);

/** A stalled client or a connect across its user's removal must not keep server memory or the organization's frames. */
describe('The stream lets go of what its client cannot hold', () => {
  it('must not let a stalled stream hold more than the pending-bytes ceiling', async () => {
    const org = await createTestOrganization();
    const [stalled, reader] = [await createOrgUser(org.id, 'stalled'), await createOrgUser(org.id, 'reader')];
    // An app may home attachments below the organization: a frame reaches only the readers of that home
    const plan = await seedAttachmentHome(org, reader.id);
    await joinAttachmentHome(org, plan, stalled.id);
    await joinAttachmentHome(org, plan, reader.id);
    const stalledStream = await openUnreadStream(stalled.id, await insertSession(stalled));
    const readerStream = await openStream(reader.id, await insertSession(reader));

    // At least 70 bytes per row makes this twice the ceiling, emitted a few per tick the way CDC messages arrive.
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
    const admin = await createOrgUser(org.id, 'race-admin', adminRole);
    const removed = await createOrgUser(org.id, 'race-removed');
    const plan = await seedAttachmentHome(org, admin.id);
    const adminStream = await openStream(admin.id, await insertSession(admin));

    let release = () => {};
    gate.held = new Promise((resolve) => {
      release = resolve;
    });
    const entered = gate.entered;
    const removedSession = await insertSession(removed);
    const { apiApp } = await import('#/routes');
    const connecting = apiApp.request('http://localhost/me/stream', { headers: removedSession.headers });
    await vi.waitFor(() => expect(gate.entered).toBe(entered + 1));

    // A removal between the guard's read and the registration: no membership event reaches the stream.
    await db.delete(membershipsTable).where(and(eq(membershipsTable.userId, removed.id), eq(membershipsTable.organizationId, org.id)));

    gate.held = null;
    release();
    const response = await connecting;
    expect(response.status).toBe(200);
    const removedStream = readStream(response, removedSession.id);
    await expectClosedWith(removedStream, 'reconnect');

    emitAttachmentDeleted(org, admin.id, plan.channelIdColumns);
    await vi.waitFor(() => expect(changesOf(adminStream).length).toBe(1));
    expect(changesOf(removedStream)).toEqual([]);
  });

  it('must not keep the stream of a client that left before it opened', async () => {
    const org = await createTestOrganization();
    const leaver = await createOrgUser(org.id, 'leaver');
    const session = await insertSession(leaver);

    // The client leaves while the connect holds: node-server cancels the body of a closed socket.
    let release = () => {};
    gate.held = new Promise((resolve) => {
      release = resolve;
    });
    const { apiApp } = await import('#/routes');
    const response = await apiApp.request('http://localhost/me/stream', { headers: session.headers });
    await response.body?.cancel();
    gate.held = null;
    release();

    await new Promise(setImmediate);
    expect(streamSubscriberManager.getByTopic(userTopic(leaver.id)).length).toBe(0);
  });
});

import type { SSEStreamingApi } from 'hono/streaming';
import { appConfig, type EntityRole } from 'shared';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import { unboundColumns } from 'shared/testing/unbound-columns';
import { afterEach, describe, expect, it } from 'vitest';
import type { ActivityRow } from '#/lib/activity-bus';
import { dispatchChange } from '#/modules/entities/helpers/dispatch-to-stream';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { mockMembershipBase } from '#/modules/memberships/memberships-mocks';
import type { StreamChange } from '#/schemas';
import { memberRole } from '../../../../tests/fixtures';
import { streamSubscriberManager } from './subscriber-manager';
import { streamSubscriber } from './tests/stream-subscriber';
import type { StreamProductEvent } from './types';

// The dispatcher must notify exactly the subscribers permitted to read each event row.
const orgA = 'org-dispatch-a';
const orgB = 'org-dispatch-b';

const membership = (organizationId: string, role: EntityRole, userId: string): MembershipBaseModel =>
  mockMembershipBase(`mem-organization-${organizationId}-${role}-${userId}`, { channelId: organizationId, userId, role });

/** Fake SSE subscriber capturing every change written to its stream. */
const fakeSubscriber = (memberships: MembershipBaseModel[], userId: string, organizationIds: string[], topicOrg: string) => {
  const received: StreamChange[] = [];
  const stream = {
    writeSSE: async ({ data }: { data: string }) => {
      received.push(JSON.parse(data));
    },
  } as unknown as SSEStreamingApi;

  return { subscriber: streamSubscriber(userId, stream, memberships, topicOrg, organizationIds), received };
};

/**
 * Rows and events must carry the full ancestor scope: `null`, not absent, for contexts the row
 * is not homed under, or `buildSubject` fail-closes with MissingAncestorError.
 */
const nullAncestorScopes = Object.fromEntries(
  appConfig.channelEntityTypes
    .filter((channelType) => channelType !== 'organization')
    .map((channelType) => [appConfig.entityIdColumnKeys[channelType], null]),
);

const attachmentRow = (id: string, organizationId: string, extra: Record<string, unknown> = {}) => ({
  id,
  organizationId,
  ...nullAncestorScopes,
  ...unboundColumns('attachment'),
  createdBy: 'author-user',
  ...extra,
});

/** A product event as the bus delivers it: its rows, each with the activity of its write and its permission fields. */
const attachmentEvent = (
  organizationId: string,
  rows: (Partial<ActivityRow> & Pick<ActivityRow, 'rowData'>)[],
  overrides: Record<string, unknown> = {},
): StreamProductEvent =>
  ({
    type: 'attachment.created',
    action: 'create',
    entityType: 'attachment',
    resourceType: null,
    tableName: 'attachments',
    tenantId: 'tenant-1',
    organizationId,
    ...nullAncestorScopes,
    rowData: null,
    rows: rows.map((row) => ({ activityId: `act-${row.rowData.id}`, actorId: null, changedFields: null, stx: null, ...row })),
    trace: null,
    ...overrides,
  }) as unknown as StreamProductEvent;

afterEach(() => {
  // Fake subscribers are registered per test; drop them so tests stay isolated.
  for (const org of [orgA, orgB]) {
    for (const subscriber of streamSubscriberManager.getByTopic(`org:${org}`)) {
      streamSubscriberManager.unregister(subscriber.id);
    }
  }
});

describe('dispatch mirror: org membership, live snapshots, events of several rows', () => {
  assumeMemberAttachmentPolicy({ read: 'own' });

  it('pings org members; a subscriber whose membership is gone gets nothing despite its topic registration', async () => {
    const member = fakeSubscriber([membership(orgA, memberRole, 'member-user')], 'member-user', [orgA], orgA);
    const admin = fakeSubscriber([membership(orgA, 'admin', 'admin-user')], 'admin-user', [orgA], orgA);
    // Membership deleted after connect: registration happened at connect time, so the engine
    // must deny per event.
    const stale = fakeSubscriber([], 'stale-user', [orgA], orgA);
    const otherOrg = fakeSubscriber([membership(orgB, memberRole, 'other-user')], 'other-user', [orgB], orgB);
    for (const { subscriber } of [member, admin, stale, otherOrg]) {
      streamSubscriberManager.register(subscriber);
    }

    // Authored by the org member, so read stays granted under a row-conditional read:'own' grant.
    await dispatchChange(attachmentEvent(orgA, [{ seq: 7, rowData: attachmentRow('attachment-1', orgA, { createdBy: 'member-user' }) }]));

    expect(member.received).toHaveLength(1); // org member: read granted
    expect(admin.received).toHaveLength(1); // org admin: read granted
    expect(stale.received).toHaveLength(0); // no live membership: engine denies
    expect(otherOrg.received).toHaveLength(0); // different org topic entirely
  });

  it('names to each reader the rows it may read, also when that is not the first', async () => {
    // A stale topic registration after membership removal: dispatch must still evaluate each row.
    const moved = fakeSubscriber([membership(orgA, memberRole, 'moved-user')], 'moved-user', [orgA, orgB], orgB);
    const adminB = fakeSubscriber([membership(orgB, 'admin', 'admin-b')], 'admin-b', [orgB], orgB);
    for (const { subscriber } of [moved, adminB]) streamSubscriberManager.register(subscriber);

    // The first row is in org B, which the moved user cannot read, the second in org A, which the admin of B cannot:
    // a dispatch that judged the first row alone would have skipped the moved user, one that named every row would
    // tell each of them a row it may not read.
    await dispatchChange(
      attachmentEvent(orgB, [
        { seq: 20, rowData: attachmentRow('attachment-a', orgB) },
        // Authored by the subscriber, so readable under both read:1 and read:'own'.
        { seq: 21, rowData: attachmentRow('attachment-b', orgA, { createdBy: 'moved-user' }) },
      ]),
    );

    expect(moved.received.map((change) => change.rows.map(({ subjectId }) => subjectId))).toEqual([['attachment-b']]);
    expect(adminB.received.map((change) => change.rows.map(({ subjectId }) => subjectId))).toEqual([['attachment-a']]);
  });

  it("tells a reader of a one-row event that row's seq and the stx and writer of its write", async () => {
    const member = fakeSubscriber([membership(orgA, 'admin', 'admin-user')], 'admin-user', [orgA], orgA);
    streamSubscriberManager.register(member.subscriber);
    const stx = { mutationId: 'mut-1', sourceId: 'tab-a', fieldTimestamps: {} };

    await dispatchChange(attachmentEvent(orgA, [{ seq: 7, stx, actorId: 'writer-user', rowData: attachmentRow('attachment-1', orgA) }]));

    // The tab that wrote the row recognises its own write by the stx and fetches nothing.
    expect(member.received).toEqual([
      expect.objectContaining({
        rows: [{ subjectId: 'attachment-1', seq: 7, stx: { mutationId: 'mut-1', sourceId: 'tab-a' }, actorId: 'writer-user' }],
      }),
    ]);
  });

  it('tells a reader of an event of several rows each row with its own seq and write, in event order', async () => {
    const member = fakeSubscriber([membership(orgA, 'admin', 'admin-user')], 'admin-user', [orgA], orgA);
    streamSubscriberManager.register(member.subscriber);

    // Sequence values of one audience need not be contiguous or in order: 21 belongs to another audience.
    const rows = [22, 20, 23].map((seq) => ({ seq, actorId: `writer-${seq}`, rowData: attachmentRow(`attachment-${seq}`, orgA) }));
    await dispatchChange(attachmentEvent(orgA, rows));

    expect(member.received).toHaveLength(1);
    expect(member.received[0].rows).toEqual(
      [22, 20, 23].map((seq) => ({ subjectId: `attachment-${seq}`, seq, stx: null, actorId: `writer-${seq}` })),
    );
  });

  it('gives deleted rows, which hold no seq, a notification without one, every row named', async () => {
    const member = fakeSubscriber([membership(orgA, 'admin', 'admin-user')], 'admin-user', [orgA], orgA);
    streamSubscriberManager.register(member.subscriber);
    const deleted = { type: 'attachment.deleted', action: 'delete' };

    await dispatchChange(attachmentEvent(orgA, [{ rowData: attachmentRow('attachment-1', orgA) }], deleted));
    const rows = ['attachment-2', 'attachment-3'].map((id) => ({ rowData: attachmentRow(id, orgA) }));
    await dispatchChange(attachmentEvent(orgA, rows, deleted));

    expect(member.received.map(({ action, rows }) => [action, rows.map(({ subjectId, seq }) => [subjectId, seq])])).toEqual([
      ['delete', [['attachment-1', null]]],
      [
        'delete',
        [
          ['attachment-2', null],
          ['attachment-3', null],
        ],
      ],
    ]);
  });

  it('names a created or updated row only with its seq, which the client fetches it by, and a deleted row without one', async () => {
    const member = fakeSubscriber([membership(orgA, 'admin', 'admin-user')], 'admin-user', [orgA], orgA);
    streamSubscriberManager.register(member.subscriber);
    // A change delivered again after its row left the table: the worker finds no seq to read back.
    const gone = { rowData: attachmentRow('attachment-gone', orgA) };

    await dispatchChange(attachmentEvent(orgA, [gone, { seq: 9, rowData: attachmentRow('attachment-1', orgA) }]));
    await dispatchChange(attachmentEvent(orgA, [gone], { type: 'attachment.updated', action: 'update' }));
    await dispatchChange(attachmentEvent(orgA, [gone], { type: 'attachment.deleted', action: 'delete' }));

    expect(member.received.map(({ action, rows }) => [action, rows.map(({ subjectId, seq }) => [subjectId, seq])])).toEqual([
      ['create', [['attachment-1', 9]]],
      ['delete', [['attachment-gone', null]]],
    ]);
  });

  it('drops draft rows for everyone: author and admin included (defense-in-depth veto)', async () => {
    // The publication row filter keeps drafts out of the stream at the source; this veto is the
    // fail-closed backstop if that filter is missing, and holds for everyone, the author included.
    const author = fakeSubscriber([membership(orgA, memberRole, 'author-user')], 'author-user', [orgA], orgA);
    const admin = fakeSubscriber([membership(orgA, 'admin', 'admin-user')], 'admin-user', [orgA], orgA);
    for (const { subscriber } of [author, admin]) {
      streamSubscriberManager.register(subscriber);
    }

    await dispatchChange(
      attachmentEvent(orgA, [{ seq: 7, rowData: attachmentRow('attachment-draft', orgA, { createdBy: 'author-user', publishedAt: null }) }]),
    );

    expect(author.received).toHaveLength(0);
    expect(admin.received).toHaveLength(0);
  });

  it('an unpublish arrives as DELETE with the old published row: old readers get the delete', async () => {
    // PostgreSQL exposes unpublish as DELETE with the old published row, so existing readers must
    // receive the normal delete-style invalidation.
    const member = fakeSubscriber([membership(orgA, memberRole, 'member-user')], 'member-user', [orgA], orgA);
    const otherOrg = fakeSubscriber([membership(orgB, memberRole, 'other-user')], 'other-user', [orgB], orgB);
    for (const { subscriber } of [member, otherOrg]) {
      streamSubscriberManager.register(subscriber);
    }

    const unpublished = attachmentRow('attachment-unpublished', orgA, { createdBy: 'member-user', publishedAt: '2026-07-04T09:00:00.000Z' });
    await dispatchChange(attachmentEvent(orgA, [{ rowData: unpublished }], { type: 'attachment.deleted', action: 'delete' }));

    expect(member.received).toHaveLength(1);
    expect(member.received[0]).toMatchObject({ action: 'delete', productType: 'attachment' });
    expect(otherOrg.received).toHaveLength(0);
  });

  it('a published row (publishedAt set) dispatches normally: the veto only hits null', async () => {
    const member = fakeSubscriber([membership(orgA, memberRole, 'member-user')], 'member-user', [orgA], orgA);
    streamSubscriberManager.register(member.subscriber);

    const published = attachmentRow('attachment-published', orgA, { createdBy: 'member-user', publishedAt: '2026-07-04T09:00:00.000Z' });
    await dispatchChange(attachmentEvent(orgA, [{ seq: 7, rowData: published }]));

    expect(member.received).toHaveLength(1);
  });

  it('does not ping anyone for an event with no readable rows', async () => {
    const { subscriber, received } = fakeSubscriber([membership(orgA, memberRole, 'moved-user')], 'moved-user', [orgA, orgB], orgB);
    streamSubscriberManager.register(subscriber);

    await dispatchChange(
      attachmentEvent(orgB, [
        { seq: 30, rowData: attachmentRow('attachment-a', orgB) },
        { seq: 31, rowData: attachmentRow('attachment-b', orgB) },
      ]),
    );

    expect(received).toHaveLength(0);
  });
});

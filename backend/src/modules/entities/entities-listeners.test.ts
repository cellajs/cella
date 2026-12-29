// review:unreviewed

import type { SSEStreamingApi } from 'hono/streaming';
import { entityIdColumnKey, hierarchy } from 'shared';
import { existingRowColumns } from 'shared/testing/existing-row-columns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ActivityEvent, type ActivityRow, activityBus } from '#/lib/activity-bus';
import { cdcSocket } from '#/lib/cdc-socket';
import { defineBackendModule } from '#/lib/module';
import { mockProductEvent } from '#/modules/entities/stream/tests/product-event';
import { streamChangeSchema, streamErrorSchema, streamPingSchema } from '#/schemas/stream-schemas';
import { log } from '#/utils/logger';
import { memberRole } from '../../../tests/fixtures';
import { changeBurst, changeHoldMs, sendHeldChanges, sendHeldChangesOnStop } from './stream/held-changes';
import { reconnectSpreadMs, streamSubscriberManager } from './stream/subscriber-manager';
import { organizationMembership, streamSubscriber } from './stream/tests/stream-subscriber';
import './entities-listeners';

const org = 'org-listeners';

// The counter rows, which this file has no database for.
const { findOrganizationIdsRebuiltAfter } = vi.hoisted(() => ({ findOrganizationIdsRebuiltAfter: vi.fn(async (): Promise<string[]> => []) }));
vi.mock('#/modules/entities/entities-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/modules/entities/entities-queries')>()),
  findOrganizationIdsRebuiltAfter,
}));

// The memberships module declares the signal; this file loads the listeners alone.
defineBackendModule({
  name: 'entities-listeners-test',
  maintainer: 'cella',
  description: 'Declares the membership signal the listeners send',
  packages: ['backend'],
  signals: [{ type: 'membership.changed', audiences: ['user', 'readers'] }],
});

const fakeSubscriber = (userId: string) => {
  const sent: { event?: string; data: string }[] = [];
  let ended = false;
  const stream = {
    writeSSE: async (message: { event?: string; data: string }) => {
      sent.push(message);
    },
    abort: () => {
      ended = true;
    },
  } as unknown as SSEStreamingApi;
  const subscriber = streamSubscriber(userId, stream, [organizationMembership(org, memberRole, userId)], org);
  streamSubscriberManager.register(subscriber, [`user:${userId}`]);
  return { subscriber, sent, isEnded: () => ended };
};

/** A membership event in the shape CDC sends. */
const membershipEvent = (action: 'create' | 'update' | 'delete', userId: string, changedFields: string[] | null = null): ActivityEvent =>
  ({
    id: `activity-${action}-${userId}`,
    type: `membership.${action}d`,
    action,
    changedFields,
    entityType: null,
    resourceType: 'membership',
    tableName: 'memberships',
    subjectId: organizationMembership(org, memberRole, userId).id,
    organizationId: org,
    rowData: organizationMembership(org, memberRole, userId),
    rows: null,
  }) as unknown as ActivityEvent;

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Sends a status payload the way CDC's socket delivers one. */
const cdcReports = (generation: number) =>
  (cdcSocket as unknown as { receiveMessage: (data: string) => void }).receiveMessage(
    JSON.stringify({ _control: 'health', payload: { status: 'healthy', reasons: [], details: { replication: 'active' }, generation } }),
  );

afterEach(async () => {
  await sendHeldChanges();
  for (const subscriber of streamSubscriberManager.all()) streamSubscriberManager.unregister(subscriber.id);
});

describe('entities listeners: a membership change on open streams', () => {
  it('must not leave a removed member with the membership their stream opened on', async () => {
    const removed = fakeSubscriber('removed-user');
    const staying = fakeSubscriber('staying-user');

    activityBus.emit(membershipEvent('delete', 'removed-user'));
    await settle();

    // Every later change is checked against the stream's own copy of the memberships.
    expect(removed.subscriber.memberships).toEqual([]);
    expect(staying.subscriber.memberships).toHaveLength(1);
    // The user hears of their own membership; those who still read the channel's people hear which channel's member lists changed.
    expect(removed.sent.map(({ event, data }) => [event, JSON.parse(data)])).toEqual([
      ['signal', { type: 'membership.changed', organizationId: org, subjectId: organizationMembership(org, memberRole, 'removed-user').id }],
    ]);
    expect(staying.sent.map(({ event, data }) => [event, JSON.parse(data)])).toEqual([
      ['signal', { type: 'membership.changed', organizationId: org, subjectId: null, channelId: org, jitterWindow: expect.any(Number) }],
    ]);
  });

  it('must not tell other members that a member changed their own mute, hide or menu order: they are never shown it', async () => {
    const muting = fakeSubscriber('muting-user');
    const other = fakeSubscriber('other-user');

    activityBus.emit(membershipEvent('update', 'muting-user', ['muted', 'updatedAt', 'updatedBy']));
    await settle();
    expect(muting.sent).toHaveLength(1);
    expect(other.sent).toEqual([]);

    // A role is shown to everyone who reads the channel's people.
    activityBus.emit(membershipEvent('update', 'muting-user', ['role', 'updatedAt', 'updatedBy']));
    await settle();
    expect(other.sent).toHaveLength(1);
  });

  it('gives a new member the membership on their open stream', async () => {
    const joiner = fakeSubscriber('joiner-user');
    joiner.subscriber.memberships = [];

    activityBus.emit(membershipEvent('create', 'joiner-user'));
    await settle();

    expect(joiner.subscriber.memberships).toHaveLength(1);
  });
});

// Every deeper ancestor column is null: an app may home the product below the organization.
const noDeeperAncestors = Object.fromEntries(hierarchy.channelTypesBelowOrganization.map((type) => [entityIdColumnKey(type), null]));
const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  organizationId: org,
  ...noDeeperAncestors,
  ...existingRowColumns('attachment'),
  createdBy: 'author-user',
  ...extra,
});

/** A product change in the shape the CDC socket hands to the bus. */
const productEvent = (action: 'create' | 'update' | 'delete', rows: Pick<ActivityRow, 'seq' | 'rowData' | 'movedFrom'>[]): ActivityEvent =>
  mockProductEvent({
    type: `attachment.${action}d`,
    action,
    entityType: 'attachment',
    organizationId: org,
    rowData: null,
    rows: rows.map((row) => ({ activityId: `act-${row.rowData.id}-${row.seq}`, actorId: null, changedFields: null, ...row })),
  });
const updateEvent = (rows: Pick<ActivityRow, 'seq' | 'rowData' | 'movedFrom'>[]) => productEvent('update', rows);

/** A reader of every attachment of the organization, by its role alone. */
const adminReader = (userId: string) => {
  const reader = fakeSubscriber(userId);
  reader.subscriber.memberships = [organizationMembership(org, 'admin', userId)];
  return reader;
};

const framesOf = (sent: { event?: string; data: string }[]) =>
  sent
    .filter(({ event }) => event === 'change')
    .map(({ data }) => {
      const { action, rows } = streamChangeSchema.parse(JSON.parse(data));
      return [action, rows?.map(({ subjectId, seq }) => `${subjectId}@${seq}`)];
    });

describe('entities listeners: a product change on open streams', () => {
  it('tells a reader the update, and the loss of each row a move took out of its reach', async () => {
    const reader = fakeSubscriber('reader-user');
    // Admin reads by role in every app config: only the draft veto makes the second row differ.
    reader.subscriber.memberships = [organizationMembership(org, 'admin', 'reader-user')];

    activityBus.emit(
      updateEvent([
        { seq: 4, rowData: row('att-kept') },
        // Moved to where nobody reads it: an unpublished draft.
        { seq: 6, rowData: row('att-lost', { publishedAt: null }), movedFrom: row('att-lost', { publishedAt: '2026-07-01T00:00:00Z' }) },
      ]),
    );
    await settle();

    expect(reader.sent.map((message) => JSON.parse(message.data))).toEqual([
      expect.objectContaining({ action: 'update', rows: [{ subjectId: 'att-kept', seq: 4 }] }),
      expect.objectContaining({ action: 'moveOut', rows: [{ subjectId: 'att-lost', seq: null }] }),
    ]);
  });
});

describe('entities listeners: a change that could not be sent', () => {
  it("ends the organization's streams with reconnect: each client catches up on what it missed", async () => {
    vi.spyOn(log, 'error').mockImplementation(() => {});
    const broken = adminReader('broken-user');
    const reader = adminReader('reader-user');
    vi.spyOn(broken.subscriber.stream, 'writeSSE').mockRejectedValueOnce(new Error('write failed'));

    activityBus.emit(updateEvent([{ seq: 4, rowData: row('att-1') }]));
    await settle();

    expect([broken.isEnded(), reader.isEnded()]).toEqual([true, true]);
    expect(reader.sent.at(-1)).toMatchObject({ event: 'error', data: expect.stringContaining('reconnect') });
  });
});

describe('entities listeners: CDC rebuilt its sync counters', () => {
  it("ends a rebuilt organization's streams with reconnect when the generation moves, and leaves them alone while it stays", async () => {
    cdcReports(4);
    const first = fakeSubscriber('first-user');
    const second = fakeSubscriber('second-user');
    const elsewhere = streamSubscriber(
      'other-user',
      first.subscriber.stream,
      [organizationMembership('org-elsewhere', memberRole, 'other-user')],
      'org-elsewhere',
    );
    streamSubscriberManager.register(elsewhere);

    // The same generation again: nothing happened.
    cdcReports(4);
    await settle();
    expect(first.isEnded()).toBe(false);

    findOrganizationIdsRebuiltAfter.mockResolvedValueOnce([org]);
    cdcReports(5);
    await settle();

    for (const { sent, isEnded } of [first, second]) {
      const [ping, error] = sent.map((message) => JSON.parse(message.data));
      expect(sent.map(({ event }) => event)).toEqual(['ping', 'error']);
      // The spread of the two streams that end, whatever else is open.
      expect(streamPingSchema.parse(ping).reconnectSpreadMs).toBe(reconnectSpreadMs(2));
      expect(streamErrorSchema.parse(error).code).toBe('reconnect');
      expect(isEnded()).toBe(true);
    }
    expect(streamSubscriberManager.all()).toEqual([elsewhere]);
  });
});

describe('entities listeners: an audience under sustained change', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await sendHeldChanges();
    vi.useRealTimers();
  });

  /** Emits a change and lets its listener run. */
  const change = async (event: ActivityEvent) => {
    activityBus.emit(event);
    await vi.advanceTimersByTimeAsync(0);
  };

  /** Spends the audience's burst on rows of its own, whose frames come first: the next change is held. */
  const spendBurst = async () => {
    for (let i = 1; i <= changeBurst; i++) await change(updateEvent([{ seq: 0, rowData: row(`burst-${i}`) }]));
  };

  it('must not send a held change to a member removed before the interval ends', async () => {
    const staying = adminReader('staying-user');
    const removed = adminReader('removed-user');

    await spendBurst();
    await change(updateEvent([{ seq: 1, rowData: row('att-1') }]));
    activityBus.emit(membershipEvent('delete', 'removed-user'));
    await vi.advanceTimersByTimeAsync(changeHoldMs);

    expect(framesOf(staying.sent).slice(changeBurst)).toEqual([['update', ['att-1@1']]]);
    expect(framesOf(removed.sent)).toHaveLength(changeBurst);
  });

  it('sends the first changes after a quiet spell at once, holds the next until the interval ends, and returns one send per interval that held nothing', async () => {
    const reader = adminReader('reader-user');

    await spendBurst();
    await change(updateEvent([{ seq: 1, rowData: row('att-1') }]));
    await vi.advanceTimersByTimeAsync(changeHoldMs - 1);
    expect(framesOf(reader.sent)).toHaveLength(changeBurst);
    await vi.advanceTimersByTimeAsync(1);
    expect(framesOf(reader.sent)).toHaveLength(changeBurst + 1);

    // The next interval holds nothing: one send goes at once again, and the change after it waits.
    await vi.advanceTimersByTimeAsync(changeHoldMs);
    await change(updateEvent([{ seq: 2, rowData: row('att-2') }]));
    await change(updateEvent([{ seq: 3, rowData: row('att-3') }]));
    expect(framesOf(reader.sent).slice(changeBurst)).toEqual([
      ['update', ['att-1@1']],
      ['update', ['att-2@2']],
    ]);
  });

  it('holds each row once with its latest change: a create stays a create, a delete replaces a create or update, a restore a delete', async () => {
    const reader = adminReader('reader-user');

    await spendBurst();
    await change(productEvent('create', [{ seq: 2, rowData: row('att-1') }]));
    await change(updateEvent([{ seq: 3, rowData: row('att-1') }]));
    await change(productEvent('create', [{ seq: 4, rowData: row('att-2') }]));
    await change(updateEvent([{ seq: 5, rowData: row('att-3') }]));
    await change(productEvent('delete', [{ rowData: row('att-2') }, { rowData: row('att-3') }]));
    await change(productEvent('delete', [{ seq: 6, rowData: row('att-4') }]));
    await change(productEvent('create', [{ seq: 7, rowData: row('att-4') }]));
    await vi.advanceTimersByTimeAsync(changeHoldMs);

    expect(framesOf(reader.sent).slice(changeBurst)).toEqual([
      ['create', ['att-1@3', 'att-4@7']],
      ['delete', ['att-2@null', 'att-3@null']],
    ]);
  });

  it('keeps the order of a stream when a change that goes at once follows a held one', async () => {
    const reader = adminReader('reader-user');

    await spendBurst();
    await change(updateEvent([{ seq: 2, rowData: row('att-2') }]));
    // A move goes at once, after what its audience holds.
    await change(updateEvent([{ seq: 3, rowData: row('att-3'), movedFrom: row('att-3') }]));

    expect(framesOf(reader.sent).slice(changeBurst)).toEqual([
      ['update', ['att-2@2']],
      ['update', ['att-3@3']],
    ]);
  });

  it('sends held rows once they fill a frame, in frames that each name their rows in commit order', async () => {
    const reader = adminReader('reader-user');

    await spendBurst();
    // Three rows a message, as CDC sends them under load: 60 held rows become 63, past what one frame lists.
    for (let seq = 1; seq <= 63; seq += 3) {
      await change(updateEvent([2, 1, 0].map((i) => ({ seq: seq + i, rowData: row(`att-${seq + i}`) }))));
    }

    const frames = reader.sent.filter(({ event }) => event === 'change').map(({ data }) => streamChangeSchema.parse(JSON.parse(data)));
    expect(frames.slice(changeBurst).map(({ rows, afterSeq, untilSeq }) => [rows?.length, afterSeq, untilSeq])).toEqual([
      [62, 0, 62],
      [1, 62, 63],
    ]);
    expect(frames[changeBurst].rows?.[0]).toMatchObject({ subjectId: 'att-1', seq: 1 });
    expect(frames[changeBurst + 1].rows?.[0]).toMatchObject({ subjectId: 'att-63', seq: 63 });
  });

  // Last in the file: no change is held for the rest of the process.
  it('sends what is held at shutdown, and every later change at once', async () => {
    const reader = adminReader('reader-user');

    await spendBurst();
    await change(updateEvent([{ seq: 1, rowData: row('att-1') }]));
    await sendHeldChangesOnStop();
    expect(framesOf(reader.sent).slice(changeBurst)).toEqual([['update', ['att-1@1']]]);

    // A burst's worth and one more, with no interval ended.
    await spendBurst();
    await change(updateEvent([{ seq: 2, rowData: row('att-2') }]));
    expect(framesOf(reader.sent).slice(-1)).toEqual([['update', ['att-2@2']]]);
  });
});

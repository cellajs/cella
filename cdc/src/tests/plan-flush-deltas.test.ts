// review:unreviewed

import { describe, expect, it } from 'vitest';
import { planFlushDeltas, signalCountersOf } from '../utils/plan-flush-deltas';
import { tableChange, tableMetaOf } from './factories';

// `attachment` parents on organization: its sequence and count deltas share one channel key, its `organizationId`.
const attachmentEntry = () => tableMetaOf('entity', 'attachment');
const membershipEntry = () => tableMetaOf('resource', 'membership');
const invitationEntry = () => tableMetaOf('resource', 'invitation');

describe('membership count deltas (via planFlushDeltas)', () => {
  it('membership create: role + total count, plus the counter of membership.changed', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: membershipEntry(),
        action: 'create',
        rowData: { id: 'mem-1', organizationId: 'org-1', channelId: 'org-1', role: 'admin' },
      }),
    ]);

    expect(plan.organizationSequenceGroups).toHaveLength(0);
    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'm:c:admin': 1, 'm:c:total': 1, 's:membership.changed': 1 });
  });

  it('membership delete: decrements role + total', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: membershipEntry(),
        action: 'delete',
        rowData: { id: 'mem-1', organizationId: 'org-1', channelId: 'org-1', role: 'member' },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'm:c:member': -1, 'm:c:total': -1, 's:membership.changed': 1 });
  });

  it('membership update (role change): swaps role counts', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: membershipEntry(),
        action: 'update',
        rowData: { id: 'mem-1', organizationId: 'org-1', channelId: 'org-1', role: 'admin' },
        oldRowData: { id: 'mem-1', organizationId: 'org-1', channelId: 'org-1', role: 'member' },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'm:c:member': -1, 'm:c:admin': 1, 's:membership.changed': 1 });
  });

  it('invitation create (pending): increments pending count', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: invitationEntry(),
        action: 'create',
        rowData: { id: 'imem-1', organizationId: 'org-1', channelId: 'org-1', status: 'pending' },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'm:c:pending': 1, 's:membership.changed': 1 });
  });

  it('invitation update (declined): decrements pending', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: invitationEntry(),
        action: 'update',
        rowData: { id: 'imem-1', organizationId: 'org-1', channelId: 'org-1', status: 'declined' },
        oldRowData: { id: 'imem-1', organizationId: 'org-1', channelId: 'org-1', status: 'pending' },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'm:c:pending': -1, 's:membership.changed': 1 });
  });
});

describe('planFlushDeltas', () => {
  it('flush of 5 attachment creates in same org: accumulates deltas', () => {
    const changes = Array.from({ length: 5 }, (_, i) =>
      tableChange({ tableMeta: attachmentEntry(), action: 'create', rowData: { id: `att-${i}`, organizationId: 'org-1' } }),
    );

    const plan = planFlushDeltas(changes);

    // All product types share one sequence group per organization.
    expect(plan.organizationSequenceGroups).toHaveLength(1);
    expect(plan.organizationSequenceGroups[0].orgKey).toBe('org-1');
    expect(plan.organizationSequenceGroups[0].changes).toHaveLength(5);

    // Without `createdAt`, the activity time falls back to Date.now().
    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({
      'e:c:attachment': 5,
      'e:c:h:attachment': 5,
      'e:li:h:attachment': expect.any(Number),
    });
  });

  it('flush with non-sequenceable changes (deletes): no seq groups, count deltas accumulated', () => {
    const changes = [
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'delete',
        rowData: { id: 'att-1', organizationId: 'org-1' },
        oldRowData: { id: 'att-1', organizationId: 'org-1' },
      }),
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'delete',
        rowData: { id: 'att-2', organizationId: 'org-1' },
        oldRowData: { id: 'att-2', organizationId: 'org-1' },
      }),
    ];

    const plan = planFlushDeltas(changes);

    expect(plan.organizationSequenceGroups).toHaveLength(0);
    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'e:c:attachment': -2, 'e:c:h:attachment': -2 });
  });

  it('flush of attachment soft deletes, each a delete carrying its tombstone: sequence group and count deltas accumulated', () => {
    const changes = [
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'delete',
        rowData: { id: 'att-1', organizationId: 'org-1', deletedAt: '2026-06-16T20:00:00.000Z' },
        oldRowData: { id: 'att-1', organizationId: 'org-1', deletedAt: null },
      }),
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'delete',
        rowData: { id: 'att-2', organizationId: 'org-1', deletedAt: '2026-06-16T20:00:00.000Z' },
        oldRowData: { id: 'att-2', organizationId: 'org-1', deletedAt: null },
      }),
    ];

    const plan = planFlushDeltas(changes);

    expect(plan.organizationSequenceGroups).toHaveLength(1);
    expect(plan.organizationSequenceGroups[0].orgKey).toBe('org-1');
    expect(plan.organizationSequenceGroups[0].changes).toHaveLength(2);
    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'e:c:attachment': -2, 'e:c:h:attachment': -2 });
  });

  it("one sequence group per organization, holding that organization's changes alone", () => {
    const changes = Array.from({ length: 3 }, (_, i) =>
      tableChange({ tableMeta: attachmentEntry(), action: 'create', rowData: { id: `att-${i}`, organizationId: `org-${i}` } }),
    );

    const plan = planFlushDeltas(changes);

    expect(plan.organizationSequenceGroups.map((g) => [g.orgKey, g.changes.map((e) => e.result.rowData.id)])).toEqual([
      ['org-0', ['att-0']],
      ['org-1', ['att-1']],
      ['org-2', ['att-2']],
    ]);
  });
});

describe('activity times (e:li:h:{type} / e:lu:h:{type})', () => {
  const createdAt = '2026-07-01T10:00:00.000Z';
  const createdAtMs = Date.parse(createdAt);

  it('attachment create sets e:li:h:attachment to the row createdAt at the home key', () => {
    const plan = planFlushDeltas([
      tableChange({ tableMeta: attachmentEntry(), action: 'create', rowData: { id: 'att-1', organizationId: 'org-1', createdAt } }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'e:c:attachment': 1, 'e:c:h:attachment': 1, 'e:li:h:attachment': createdAtMs });
  });

  it('two creates in one flush max-merge the stamp (timestamps must not sum)', () => {
    const laterCreatedAt = '2026-07-02T10:00:00.000Z';
    const plan = planFlushDeltas([
      tableChange({ tableMeta: attachmentEntry(), action: 'create', rowData: { id: 'att-1', organizationId: 'org-1', createdAt: laterCreatedAt } }),
      tableChange({ tableMeta: attachmentEntry(), action: 'create', rowData: { id: 'att-2', organizationId: 'org-1', createdAt } }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({
      'e:c:attachment': 2,
      'e:c:h:attachment': 2,
      'e:li:h:attachment': Date.parse(laterCreatedAt),
    });
  });

  it('missing createdAt falls back to Date.now()', () => {
    const before = Date.now();
    const plan = planFlushDeltas([
      tableChange({ tableMeta: attachmentEntry(), action: 'create', rowData: { id: 'att-1', organizationId: 'org-1' } }),
    ]);
    const after = Date.now();

    const activityAt = plan.countDeltasByChannelKey.get('org-1')?.['e:li:h:attachment'];
    expect(activityAt).toBeGreaterThanOrEqual(before);
    expect(activityAt).toBeLessThanOrEqual(after);
  });

  it('a row created directly published takes li: from publishedAt', () => {
    const publishedAt = '2026-07-01T10:00:00.500Z';
    const plan = planFlushDeltas([
      tableChange({ tableMeta: attachmentEntry(), action: 'create', rowData: { id: 'att-1', organizationId: 'org-1', createdAt, publishedAt } }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({
      'e:c:attachment': 1,
      'e:c:h:attachment': 1,
      'e:li:h:attachment': Date.parse(publishedAt),
    });
  });

  it('genuine update sets e:lu:h:attachment to the row updatedAt, not e:li:h:', () => {
    const updatedAt = '2026-07-05T10:00:00.000Z';
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'update',
        rowData: { id: 'att-1', organizationId: 'org-1', createdAt, updatedAt, deletedAt: null },
        oldRowData: { id: 'att-1', organizationId: 'org-1', createdAt, deletedAt: null },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'e:lu:h:attachment': Date.parse(updatedAt) });
  });

  it('update with missing updatedAt falls back to Date.now()', () => {
    const before = Date.now();
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'update',
        rowData: { id: 'att-1', organizationId: 'org-1', createdAt, deletedAt: null },
        oldRowData: { id: 'att-1', organizationId: 'org-1', createdAt, deletedAt: null },
      }),
    ]);
    const after = Date.now();

    const activityAt = plan.countDeltasByChannelKey.get('org-1')?.['e:lu:h:attachment'];
    expect(activityAt).toBeGreaterThanOrEqual(before);
    expect(activityAt).toBeLessThanOrEqual(after);
  });

  it('soft-deletes never move an activity time', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'delete',
        rowData: { id: 'att-2', organizationId: 'org-1', createdAt, deletedAt: '2026-07-03T10:00:00.000Z' },
        oldRowData: { id: 'att-2', organizationId: 'org-1', createdAt, deletedAt: null },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'e:c:attachment': -1, 'e:c:h:attachment': -1 });
  });

  it('restore moves no activity time either (remapped create is not a new post)', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'update',
        rowData: { id: 'att-1', organizationId: 'org-1', createdAt, deletedAt: null },
        oldRowData: { id: 'att-1', organizationId: 'org-1', createdAt, deletedAt: '2026-07-03T10:00:00.000Z' },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'e:c:attachment': 1, 'e:c:h:attachment': 1 });
  });
});

// The publication row filter delivers a publish as INSERT, an unpublish as DELETE, and no plain draft edit.
describe('draft lifecycle count deltas (publication row filter delivery)', () => {
  const createdAt = '2026-07-01T10:00:00.000Z';
  const publishedAt = '2026-07-04T09:00:00.000Z';

  it('a publish edge arrives as INSERT: counts as a create and takes li: from publishedAt', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'create',
        rowData: { id: 'att-1', organizationId: 'org-1', createdAt, updatedAt: publishedAt, publishedAt, deletedAt: null },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({
      'e:c:attachment': 1,
      'e:c:h:attachment': 1,
      'e:li:h:attachment': Date.parse(publishedAt),
    });
    expect(plan.organizationSequenceGroups).toHaveLength(1);
  });

  it('an unpublish arrives as DELETE with the old published row: counts as a delete, moves no activity time', () => {
    // CDC deletes snapshot the old row into rowData; oldRowData is null.
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'delete',
        rowData: { id: 'att-1', organizationId: 'org-1', createdAt, publishedAt, deletedAt: null },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'e:c:attachment': -1, 'e:c:h:attachment': -1 });
  });

  it('publishing a trashed row arrives as INSERT with deletedAt set: counts nothing', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'create',
        rowData: { id: 'att-1', organizationId: 'org-1', createdAt, publishedAt, deletedAt: '2026-07-03T10:00:00.000Z' },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toBeUndefined();
    expect(plan.organizationSequenceGroups).toHaveLength(1); // still sequenced (tombstone is delta-fetchable)
  });

  it('soft-deleting a PUBLISHED row is a delete with its tombstone and decrements (the two dimensions compose)', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'delete',
        rowData: { id: 'att-1', organizationId: 'org-1', createdAt, publishedAt, deletedAt: '2026-07-05T10:00:00.000Z' },
        oldRowData: { id: 'att-1', organizationId: 'org-1', createdAt, publishedAt, deletedAt: null },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'e:c:attachment': -1, 'e:c:h:attachment': -1 });
  });

  it('restoring a PUBLISHED row from trash re-counts it but does not move li: (old content)', () => {
    const plan = planFlushDeltas([
      tableChange({
        tableMeta: attachmentEntry(),
        action: 'update',
        rowData: { id: 'att-1', organizationId: 'org-1', createdAt, publishedAt, deletedAt: null },
        oldRowData: { id: 'att-1', organizationId: 'org-1', createdAt, publishedAt, deletedAt: '2026-07-05T10:00:00.000Z' },
      }),
    ]);

    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({ 'e:c:attachment': 1, 'e:c:h:attachment': 1 });
  });
});

/** A live signal carries its counter: a client that heard the signal skips that counter at its next catchup. */
describe('signalCountersOf: the counter each change gives its signals', () => {
  const membership = (id: string, organizationId: string) =>
    tableChange({ tableMeta: membershipEntry(), action: 'create', rowData: { id, organizationId, channelId: organizationId, role: 'member' } });

  it('gives the changes of one organization consecutive counters in commit order, the last one the value the flush left', () => {
    const changes = [membership('mem-1', 'org-1'), membership('mem-2', 'org-2'), membership('mem-3', 'org-1')];
    const attachment = tableChange({ tableMeta: attachmentEntry(), action: 'create', rowData: { id: 'att-1', organizationId: 'org-1' } });
    const counters = new Map([
      ['org-1', { 's:membership.changed': 7 }],
      ['org-2', { 's:membership.changed': 3 }],
    ]);

    const countersByChange = signalCountersOf([...changes, attachment], counters);

    expect(changes.map((change) => countersByChange.get(change))).toEqual([
      { 'membership.changed': 6 },
      { 'membership.changed': 3 },
      { 'membership.changed': 7 },
    ]);
    expect(countersByChange.has(attachment)).toBe(false);
  });

  it('gives no counter without the counter row of its organization', () => {
    const change = membership('mem-1', 'org-1');

    expect(signalCountersOf([change], new Map()).has(change)).toBe(false);
  });
});

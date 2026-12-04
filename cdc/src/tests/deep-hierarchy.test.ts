import { makeDeepHierarchy } from 'shared/testing/deep-fixture';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { log } from '../lib/pino';
import type { CdcActivity } from '../pipeline/parse-message';
import { createActivity } from '../services/create-activity';
import { computeBatchUnifiedDeltas, resolveChannelKey, signalVersionsOf } from '../utils/compute-unified-deltas';
import { getCountDeltas } from '../utils/count-deltas';
import { changeEvent, mockCdcActivity, tableMetaOf } from './factories';

// `course` stays non-nullable so the warning suite below can prove a null non-nullable ancestor warns.
const h = makeDeepHierarchy(['project', 'courseSection']);

const itemMeta = () => tableMetaOf('entity', 'item');

const itemActivity = (action: CdcActivity['action'], organizationId: string | null = 'o1') => mockCdcActivity({ action, organizationId });

const fullDepthRow = { id: 'i1', projectId: 'p1', courseSectionId: 's1', courseId: 'c1', organizationId: 'o1', deletedAt: null };
/** Item attached to a course section (no project). */
const sectionRow = { ...fullDepthRow, projectId: null };
/** Course-stream item: lives directly on the course. */
const courseStreamRow = { ...fullDepthRow, projectId: null, courseSectionId: null };

const mockEvent = (
  action: CdcActivity['action'],
  rowData: Record<string, unknown> & { id: string },
  oldRowData: (Record<string, unknown> & { id: string }) | null = null,
  organizationId: string | null = 'o1',
) => changeEvent({ tableMeta: itemMeta(), action, rowData, oldRowData, organizationId });

beforeEach(() => {
  vi.mocked(log.warn).mockClear();
});

// Deepest-non-null-ancestor attribution on a synthetic 4-level hierarchy (organization > course >
// courseSection > project) where an `item` product attaches at any depth.

// ── Seq scope ────────────────────────────────────────────────────────────────

describe('home channel: deepest non-null ancestor (resolveChannelKey)', () => {
  const activity = (organizationId: string | null = 'o1') => mockCdcActivity({ organizationId });

  it('full-depth row scopes to its project', () => {
    expect(resolveChannelKey('item', fullDepthRow, activity(), h)).toBe('p1');
  });

  it('section-level row falls through the null project to its section', () => {
    expect(resolveChannelKey('item', sectionRow, activity(), h)).toBe('s1');
  });

  it('course-stream row scopes to its course', () => {
    expect(resolveChannelKey('item', courseStreamRow, activity(), h)).toBe('c1');
  });

  it('falls back to the activity org when the row has no ancestor ids', () => {
    expect(resolveChannelKey('item', { id: 'i1' }, activity(), h)).toBe('o1');
  });

  it('throws when there is no context at all (hierarchy requires an organization)', () => {
    expect(() => resolveChannelKey('item', { id: 'i1' }, activity(null), h)).toThrow(/organization ancestor/);
  });
});

describe('sequence groups per organization (computeBatchUnifiedDeltas)', () => {
  it('variable-depth rows in one org share ONE sequence group (all depths, one order)', () => {
    const plan = computeBatchUnifiedDeltas([mockEvent('create', fullDepthRow), mockEvent('create', { ...courseStreamRow, id: 'i2' })], h);

    expect(plan.orgSequenceGroups).toHaveLength(1);
    expect(plan.orgSequenceGroups[0].orgKey).toBe('o1');
    expect(plan.orgSequenceGroups[0].events).toHaveLength(2);
  });

  it('same-org rows preserve WAL order within the group', () => {
    const plan = computeBatchUnifiedDeltas([mockEvent('create', fullDepthRow), mockEvent('create', { ...fullDepthRow, id: 'i2' })], h);
    expect(plan.orgSequenceGroups).toHaveLength(1);
    expect(plan.orgSequenceGroups[0].events.map((e) => e.result.rowData.id)).toEqual(['i1', 'i2']);
  });

  it('an org-less row fails the batch loudly instead of inventing a scope', () => {
    expect(() => computeBatchUnifiedDeltas([mockEvent('create', { id: 'i1' }, null, null)], h)).toThrow(/organization ancestor/);
  });
});

// ── Counters ─────────────────────────────────────────────────────────────────

describe('counter attribution: org + every non-null ancestor (getCountDeltas)', () => {
  it('full-depth create bumps org, course, section AND project; stamps the project only', () => {
    const deltas = getCountDeltas(itemMeta(), itemActivity('create'), fullDepthRow, null, h);
    expect(deltas).toEqual(
      expect.arrayContaining([
        { channelKey: 'o1', deltas: { 'e:c:item': 1 } },
        { channelKey: 'p1', deltas: { 'e:c:item': 1 } },
        { channelKey: 's1', deltas: { 'e:c:item': 1 } },
        { channelKey: 'c1', deltas: { 'e:c:item': 1 } },
        // Home-scoped signals stay at the home context and never fan out to higher ancestors.
        { channelKey: 'p1', deltas: { 'e:c:h:item': 1 } },
        { channelKey: 'p1', deltas: { 'e:li:h:item': expect.any(Number) } },
      ]),
    );
    expect(deltas).toHaveLength(6);
  });

  it('course-stream create bumps only org and course; stamps the course', () => {
    const deltas = getCountDeltas(itemMeta(), itemActivity('create'), courseStreamRow, null, h);
    expect(deltas).toEqual(
      expect.arrayContaining([
        { channelKey: 'o1', deltas: { 'e:c:item': 1 } },
        { channelKey: 'c1', deltas: { 'e:c:item': 1 } },
        { channelKey: 'c1', deltas: { 'e:c:h:item': 1 } },
        { channelKey: 'c1', deltas: { 'e:li:h:item': expect.any(Number) } },
      ]),
    );
    expect(deltas).toHaveLength(4);
  });

  it('the stamp carries the row createdAt as epoch ms at the home key', () => {
    const createdAt = '2026-07-01T10:00:00.000Z';
    const deltas = getCountDeltas(itemMeta(), itemActivity('create'), { ...fullDepthRow, createdAt }, null, h);
    expect(deltas).toContainEqual({ channelKey: 'p1', deltas: { 'e:li:h:item': Date.parse(createdAt) } });
    const stamped = deltas.filter((d) => 'e:li:h:item' in d.deltas);
    expect(stamped).toHaveLength(1);
  });

  it('hard delete decrements from the old row', () => {
    const deltas = getCountDeltas(itemMeta(), itemActivity('delete'), { id: 'i1' }, sectionRow, h);
    expect(deltas).toEqual(
      expect.arrayContaining([
        { channelKey: 'o1', deltas: { 'e:c:item': -1 } },
        { channelKey: 's1', deltas: { 'e:c:item': -1 } },
        { channelKey: 'c1', deltas: { 'e:c:item': -1 } },
        { channelKey: 's1', deltas: { 'e:c:h:item': -1 } },
      ]),
    );
    expect(deltas).toHaveLength(4);
  });

  it('batch merge: two rows at different depths accumulate per context', () => {
    const plan = computeBatchUnifiedDeltas([mockEvent('create', fullDepthRow), mockEvent('create', { ...courseStreamRow, id: 'i2' })], h);
    // Activity stamps go to each row's home context only.
    expect(plan.countDeltasByChannelKey.get('o1')).toEqual({ 'e:c:item': 2 });
    expect(plan.countDeltasByChannelKey.get('c1')).toEqual({ 'e:c:item': 2, 'e:c:h:item': 1, 'e:li:h:item': expect.any(Number) });
    expect(plan.countDeltasByChannelKey.get('s1')).toEqual({ 'e:c:item': 1 });
    expect(plan.countDeltasByChannelKey.get('p1')).toEqual({ 'e:c:item': 1, 'e:c:h:item': 1, 'e:li:h:item': expect.any(Number) });
  });
});

describe('reparent updates re-credit the ancestor diff', () => {
  it('project→project move (same course): only the projects change, lu stamps the new home', () => {
    const deltas = getCountDeltas(itemMeta(), itemActivity('update'), { ...fullDepthRow, projectId: 'p2' }, fullDepthRow, h);
    expect(deltas).toEqual(
      expect.arrayContaining([
        { channelKey: 'p2', deltas: { 'e:c:item': 1 } },
        { channelKey: 'p1', deltas: { 'e:c:item': -1 } },
        { channelKey: 'p1', deltas: { 'e:c:h:item': -1 } },
        { channelKey: 'p2', deltas: { 'e:c:h:item': 1 } },
        { channelKey: 'p2', deltas: { 'e:lu:h:item': expect.any(Number) } },
      ]),
    );
    expect(deltas).toHaveLength(5);
  });

  it('re-attach deeper (section → project): only the project is credited', () => {
    const deltas = getCountDeltas(itemMeta(), itemActivity('update'), fullDepthRow, sectionRow, h);
    expect(deltas).toEqual([
      { channelKey: 'p1', deltas: { 'e:c:item': 1 } },
      { channelKey: 's1', deltas: { 'e:c:h:item': -1 } },
      { channelKey: 'p1', deltas: { 'e:c:h:item': 1 } },
      { channelKey: 'p1', deltas: { 'e:lu:h:item': expect.any(Number) } },
    ]);
  });

  it('cross-course move re-credits the whole differing chain, org untouched', () => {
    const moved = { ...fullDepthRow, projectId: 'p2', courseSectionId: 's2', courseId: 'c2' };
    const deltas = getCountDeltas(itemMeta(), itemActivity('update'), moved, fullDepthRow, h);
    expect(deltas).toEqual(
      expect.arrayContaining([
        { channelKey: 'p2', deltas: { 'e:c:item': 1 } },
        { channelKey: 's2', deltas: { 'e:c:item': 1 } },
        { channelKey: 'c2', deltas: { 'e:c:item': 1 } },
        { channelKey: 'p1', deltas: { 'e:c:item': -1 } },
        { channelKey: 's1', deltas: { 'e:c:item': -1 } },
        { channelKey: 'c1', deltas: { 'e:c:item': -1 } },
        { channelKey: 'p1', deltas: { 'e:c:h:item': -1 } },
        { channelKey: 'p2', deltas: { 'e:c:h:item': 1 } },
        { channelKey: 'p2', deltas: { 'e:lu:h:item': expect.any(Number) } },
      ]),
    );
    expect(deltas).toHaveLength(9);
  });

  it('no ancestor change → only the lu stamp at the home context', () => {
    const deltas = getCountDeltas(itemMeta(), itemActivity('update'), fullDepthRow, fullDepthRow, h);
    expect(deltas).toEqual([{ channelKey: 'p1', deltas: { 'e:lu:h:item': expect.any(Number) } }]);
  });

  it('reparent while soft-deleted → no deltas (row is not counted anywhere)', () => {
    const trashed = { ...fullDepthRow, deletedAt: '2026-07-07T12:00:00Z' };
    const deltas = getCountDeltas(itemMeta(), itemActivity('update'), { ...trashed, projectId: 'p2' }, trashed, h);
    expect(deltas).toEqual([]);
  });
});

describe('soft-delete / restore transitions on variable-depth rows', () => {
  it('soft-delete of a course-stream item decrements exactly its non-null ancestors', () => {
    const deltas = getCountDeltas(itemMeta(), itemActivity('delete'), { ...courseStreamRow, deletedAt: '2026-07-07T12:00:00Z' }, courseStreamRow, h);
    expect(deltas).toEqual(
      expect.arrayContaining([
        { channelKey: 'o1', deltas: { 'e:c:item': -1 } },
        { channelKey: 'c1', deltas: { 'e:c:item': -1 } },
        { channelKey: 'c1', deltas: { 'e:c:h:item': -1 } },
      ]),
    );
    expect(deltas).toHaveLength(3);
  });

  it('restore counts the row again on the same set', () => {
    const deltas = getCountDeltas(itemMeta(), itemActivity('update'), courseStreamRow, { ...courseStreamRow, deletedAt: '2026-07-07T12:00:00Z' }, h);
    expect(deltas).toEqual(
      expect.arrayContaining([
        { channelKey: 'o1', deltas: { 'e:c:item': 1 } },
        { channelKey: 'c1', deltas: { 'e:c:item': 1 } },
        { channelKey: 'c1', deltas: { 'e:c:h:item': 1 } },
      ]),
    );
    expect(deltas).toHaveLength(3);
  });
});

// ── Versioned signals ────────────────────────────────────────────────────────

describe('the versions of channel.deleted and channel.updated (getCountDeltas)', () => {
  const channelChange = (type: string, action: CdcActivity['action'], organizationId: string | null = 'o1') =>
    getCountDeltas(
      tableMetaOf('entity', type),
      mockCdcActivity({ action, organizationId }),
      { id: `${type}-1` },
      { id: `${type}-1`, organizationId },
      h,
    );
  const versions = (deltas: ReturnType<typeof getCountDeltas>) =>
    deltas.filter((delta) => Object.keys(delta.deltas).some((key) => key.startsWith('s:')));

  it("moves on the organization's row at the delete and the update of every channel below it, and at no create", () => {
    for (const type of ['course', 'courseSection', 'project']) {
      expect(versions(channelChange(type, 'delete'))).toEqual([{ channelKey: 'o1', deltas: { 's:channel.deleted': 1 } }]);
      expect(versions(channelChange(type, 'update'))).toEqual([{ channelKey: 'o1', deltas: { 's:channel.updated': 1 } }]);
      expect(versions(channelChange(type, 'create'))).toEqual([]);
    }
  });

  it("moves `channel.updated` on an organization's own row at its update, and counts nothing at its create, update or delete", () => {
    const organization = tableMetaOf('entity', 'organization');
    const row = { id: 'o1', tenantId: 't1', publishedAt: '2026-01-01T00:00:00.000Z', deletedAt: null };
    const change = (action: CdcActivity['action']) =>
      getCountDeltas(organization, createActivity(organization, row, action, null, h), row, action === 'update' ? row : null, h);

    expect(change('update')).toEqual([{ channelKey: 'o1', deltas: { 's:channel.updated': 1 } }]);
    expect(change('create')).toEqual([]);
    expect(change('delete')).toEqual([]);
  });

  it('gives each of the channel rows one flush updates a version of its own, as an archive with the channels inside does', () => {
    const channelUpdate = (type: string, rowData: Record<string, unknown> & { id: string }) =>
      changeEvent({
        tableMeta: tableMetaOf('entity', type),
        action: 'update',
        rowData: { organizationId: 'o1', ...rowData },
        oldRowData: { organizationId: 'o1', ...rowData },
      });
    const course = channelUpdate('course', { id: 'c1' });
    const section = channelUpdate('courseSection', { id: 's1', courseId: 'c1' });
    const project = channelUpdate('project', { id: 'p1', courseId: 'c1', courseSectionId: 's1' });
    const events = [course, section, project];

    expect(computeBatchUnifiedDeltas(events, h).countDeltasByChannelKey.get('o1')?.['s:channel.updated']).toBe(3);

    // Each change carries its own version, with which the API names its row to that row's readers.
    const signalVersions = signalVersionsOf(events, new Map([['o1', { 's:channel.updated': 12 }]]), h);
    expect(events.map((event) => signalVersions.get(event))).toEqual([
      { 'channel.updated': 10 },
      { 'channel.updated': 11 },
      { 'channel.updated': 12 },
    ]);
  });

  it('moves once for a cascade, at its root: a channel deleted with an ancestor in the same flush is covered by it', () => {
    const channelDelete = (type: string, rowData: Record<string, unknown> & { id: string }) =>
      changeEvent({ tableMeta: tableMetaOf('entity', type), action: 'delete', rowData: { organizationId: 'o1', ...rowData } });
    const course = channelDelete('course', { id: 'c1' });
    const section = channelDelete('courseSection', { id: 's1', courseId: 'c1' });
    const project = channelDelete('project', { id: 'p1', courseId: 'c1', courseSectionId: 's1' });
    const elsewhere = channelDelete('project', { id: 'p9', courseId: 'c2', courseSectionId: null });
    const events = [section, project, course, elsewhere];

    expect(computeBatchUnifiedDeltas(events, h).countDeltasByChannelKey.get('o1')?.['s:channel.deleted']).toBe(2);

    // The API sends no live signal for a covered delete, which carries an empty record.
    const signalVersions = signalVersionsOf(events, new Map([['o1', { 's:channel.deleted': 9 }]]), h);
    expect(events.map((event) => signalVersions.get(event))).toEqual([{}, {}, { 'channel.deleted': 8 }, { 'channel.deleted': 9 }]);
  });
});

// ── Nullable-ancestor warnings ───────────────────────────────────────────────

describe('missing-ancestor warnings respect nullableAncestors', () => {
  it('a variable-depth row with only nullable ancestors missing warns nothing', () => {
    createActivity(itemMeta(), courseStreamRow, 'create', null, h);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('a missing non-nullable ancestor still warns', () => {
    createActivity(itemMeta(), { ...courseStreamRow, courseId: null }, 'create', null, h);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('courseId'), expect.anything());
  });
});

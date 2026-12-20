// review:unreviewed

import type { SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Executor } from '../lib/db';
import type { CounterDeltas } from '../types';
import type { FlushDeltaPlan } from '../utils/plan-flush-deltas';
import { tableChange, tableMetaOf } from './factories';

interface DbOp {
  type: 'upsert' | 'execute';
  sql?: string;
  /** The deltas an upsert sent, by channel key. */
  deltas?: Record<string, Record<string, number>>;
}

const dbOps: DbOp[] = [];
let upsertReturnValue: Record<string, number> = {};

/** Stands in for the flush's transaction. */
const db = {
  execute: vi.fn(async (query: SQL) => {
    const chunks = query.queryChunks;
    const sqlParts = chunks.map((c: any) => c?.value ?? String(c ?? '')).join('');
    if (!sqlParts.includes('channel_counters')) {
      dbOps.push({ type: 'execute', sql: sqlParts });
      return { rows: [], rowCount: 1 };
    }
    const deltas = JSON.parse(chunks.find((c: any) => typeof c === 'string')!) as Record<string, Record<string, number>>;
    dbOps.push({ type: 'upsert', deltas });
    const channelKeys = Object.keys(deltas);
    return { rows: channelKeys.map((channel_key) => ({ channel_key, counts: upsertReturnValue })), rowCount: channelKeys.length };
  }),
} as unknown as Executor;

const { applyFlushDeltas } = await import('../utils/apply-flush-deltas');
const { mergeDelta } = await import('../utils/plan-flush-deltas');

beforeEach(() => {
  dbOps.length = 0;
  upsertReturnValue = {};
});

describe('applyFlushDeltas', () => {
  const mockChange = (id: string) =>
    tableChange({ tableMeta: tableMetaOf('entity', 'task'), action: 'create', rowData: { id, projectId: 'proj-1', organizationId: 'org-1' } });

  it('assigns sequential sequence values to changes from the reserved range', async () => {
    upsertReturnValue = { sequence: 5 }; // highSeq = 5, count = 3, baseSeq = 2

    const changes = [mockChange('t1'), mockChange('t2'), mockChange('t3')];

    const plan: FlushDeltaPlan = {
      organizationSequenceGroups: [{ orgKey: 'org-1', changes }],
      countDeltasByChannelKey: new Map([
        ['org-1', { 'e:c:task': 3 }],
        ['proj-1', { 'e:c:task': 3 }],
      ]),
    };

    await applyFlushDeltas(plan, db);

    expect(changes[0].seq).toBe(3);
    expect(changes[1].seq).toBe(4);
    expect(changes[2].seq).toBe(5);
  });

  it('one upsert reserves the sequence, moves the org frontier and carries the other counts; one statement writes the seq back', async () => {
    upsertReturnValue = { sequence: 2, 'e:c:task': 2 };

    const changes = [mockChange('t1'), mockChange('t2')];

    const plan: FlushDeltaPlan = {
      organizationSequenceGroups: [{ orgKey: 'org-1', changes }],
      countDeltasByChannelKey: new Map([
        ['org-1', { 'e:c:task': 2 }],
        ['proj-1', { 'e:c:task': 2 }],
      ]),
    };

    await applyFlushDeltas(plan, db);

    // The frontier is the position of the type's last change in the reserved range: the database adds the sequence before it.
    const upserts = dbOps.filter((op) => op.type === 'upsert');
    expect(upserts.map((op) => op.deltas)).toEqual([{ 'org-1': { 'e:c:task': 2, 'e:f:task': 2, sequence: 2 }, 'proj-1': { 'e:c:task': 2 } }]);
    // Per table: one statement locks the rows in id order and sequences them.
    const executes = dbOps.filter((op) => op.type === 'execute');
    expect(executes).toHaveLength(1);
    expect(executes[0].sql).toContain('ORDER BY r.id FOR NO KEY UPDATE');
    expect(executes[0].sql).toContain('SET seq');
  });

  it('every sequenced change bumps the frontier: tombstones of published rows included', async () => {
    // Drafts never reach apply: the publication row filter and the parse-message guard remove them.
    upsertReturnValue = { sequence: 2 };

    const tombstoneChange = (id: string) => {
      const change = mockChange(id);
      (change.result.rowData as Record<string, unknown>).deletedAt = '2026-07-05T10:00:00.000Z';
      return change;
    };
    const changes = [mockChange('t1'), tombstoneChange('t2')];

    const plan: FlushDeltaPlan = {
      organizationSequenceGroups: [{ orgKey: 'org-1', changes }],
      countDeltasByChannelKey: new Map(),
    };

    await applyFlushDeltas(plan, db);

    expect(changes[0].seq).toBe(1);
    expect(changes[1].seq).toBe(2);
    // The tombstone's position is the frontier; no channel below the organization.
    expect(dbOps.filter((op) => op.type === 'upsert').map((op) => op.deltas)).toEqual([{ 'org-1': { 'e:f:task': 2, sequence: 2 } }]);
    expect(dbOps.filter((op) => op.type === 'execute')).toHaveLength(1);
  });

  it('sequences a row that changed twice in one flush once, with its last position', async () => {
    upsertReturnValue = { sequence: 3 };
    const changes = [mockChange('t1'), mockChange('t2'), mockChange('t1')];

    await applyFlushDeltas({ organizationSequenceGroups: [{ orgKey: 'org-1', changes }], countDeltasByChannelKey: new Map() }, db);

    // Each change keeps the position it was given, for its message to the API.
    expect(changes.map((change) => change.seq)).toEqual([1, 2, 3]);
    // The mock types its argument as a query; the test reads the SQL object drizzle passed.
    const sequencing = vi.mocked(db.execute).mock.calls.at(-1)?.[0] as unknown as { queryChunks: unknown[] };
    const params = JSON.stringify(sequencing.queryChunks);
    expect(params.match(/"t1"/g)).toHaveLength(1);
    expect(params.match(/"t2"/g)).toHaveLength(1);
  });

  it('handles empty plan', async () => {
    const plan: FlushDeltaPlan = { organizationSequenceGroups: [], countDeltasByChannelKey: new Map() };

    await applyFlushDeltas(plan, db);
    expect(dbOps).toHaveLength(0);
  });
});

describe('mergeDelta', () => {
  const merged = (held: Record<string, number>, ...deltas: Record<string, number>[]) => {
    const map = new Map([['org-1', held]]);
    for (const delta of deltas) mergeDelta(map, 'org-1', delta);
    return map.get('org-1');
  };

  it('adds a count to the one a channel already holds', () => {
    expect(merged({ membership: 2, 'e:c:task': 1 }, { 'e:c:task': 2, 'm:c:admin': 1 })).toEqual({ membership: 2, 'e:c:task': 3, 'm:c:admin': 1 });
  });

  it('must not add up activity times: the later one stays', () => {
    const held = { 'e:li:h:task': 1_751_000_000_000, 'e:lu:h:task': 1_751_000_000_000 };

    expect(merged({ ...held }, { 'e:li:h:task': 1_750_000_000_000, 'e:lu:h:task': 1_750_000_000_000 })).toEqual(held);
    expect(merged({ ...held }, { 'e:li:h:task': 1_752_000_000_000, 'e:lu:h:task': 1_753_000_000_000 })).toEqual({
      'e:li:h:task': 1_752_000_000_000,
      'e:lu:h:task': 1_753_000_000_000,
    });
  });

  it('must not add up frontiers or set one back: the highest stays', () => {
    expect(merged({ 'e:f:task': 40 }, { 'e:f:task': 35 })).toEqual({ 'e:f:task': 40 });
    expect(merged({ 'e:f:task': 40 }, { 'e:f:task': 35 }, { 'e:f:task': 41 })).toEqual({ 'e:f:task': 41 });
  });

  it('takes a key the channel does not hold yet as it is', () => {
    expect(merged({ 's:membership.changed': 1 }, { 'e:li:h:task': 1_751_000_000_000, 'e:f:task': 7, 'e:c:task': 1 })).toEqual({
      's:membership.changed': 1,
      'e:li:h:task': 1_751_000_000_000,
      'e:f:task': 7,
      'e:c:task': 1,
    });
  });

  it('starts a channel it has no deltas for with a copy, so the caller keeps its own object', () => {
    const map: CounterDeltas = new Map();
    const first = { 'e:c:task': 1 };
    mergeDelta(map, 'org-1', first);
    mergeDelta(map, 'org-1', { 'e:c:task': 1 });

    expect(map.get('org-1')).toEqual({ 'e:c:task': 2 });
    expect(first).toEqual({ 'e:c:task': 1 });
  });
});

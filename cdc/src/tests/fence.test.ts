// review:unreviewed

import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/db', () => ({ cdcDb: {}, recountDb: {} }));
vi.mock('../pipeline/collect-message', () => ({ runBetweenFlushes: vi.fn() }));

import { addCounts, fence, isVisibleIn, parseSnapshot, plainCounts } from '../lib/fence';
import { compareSyncCounters } from '../pipeline/sync-counters';
import type { CounterDeltas } from '../types';

const counters = (entries: Record<string, Record<string, number>>): CounterDeltas => new Map(Object.entries(entries));

describe('isVisibleIn: did a count from the tables already see a transaction', () => {
  const snapshot = parseSnapshot('100:110:103,107');

  it.each([
    [99, true, 'finished before the oldest transaction still running'],
    [101, true, 'finished while others ran'],
    [103, false, 'still running when the snapshot was taken'],
    [107, false, 'still running when the snapshot was taken'],
    [109, true, 'the last one to finish before the snapshot'],
    [110, false, 'had not started'],
    [500, false, 'started long after'],
  ])('transaction %i: %s (%s)', (xid, visible) => {
    expect(isVisibleIn(xid, snapshot)).toBe(visible);
  });

  it('reads a snapshot without running transactions', () => {
    expect(parseSnapshot('100:100:')).toEqual({ xmin: 100n, xmax: 100n, xip: new Set() });
    expect(isVisibleIn(99, parseSnapshot('100:100:'))).toBe(true);
    expect(isVisibleIn(100, parseSnapshot('100:100:'))).toBe(false);
  });

  it('places a 32-bit id from the stream in the epoch of a 64-bit snapshot', () => {
    // The counter has wrapped twice: ids in the snapshot carry the epoch, the stream's id does not.
    const epoch = 2n << 32n;
    const wrapped = parseSnapshot(`${epoch + 100n}:${epoch + 110n}:${epoch + 103n}`);

    expect(isVisibleIn(101, wrapped)).toBe(true);
    expect(isVisibleIn(103, wrapped)).toBe(false);
    expect(isVisibleIn(110, wrapped)).toBe(false);
  });

  it('places an id from just before a wrap in the epoch before the snapshot', () => {
    const justWrapped = parseSnapshot(`${(1n << 32n) - 5n}:${(1n << 32n) + 3n}:`);

    // 4294967290 is 6 below the wrap: it finished before the snapshot's oldest.
    expect(isVisibleIn(4294967290, justWrapped)).toBe(true);
    // 2 is in the new epoch and below xmax: visible. 3 is xmax itself: not.
    expect(isVisibleIn(2, justWrapped)).toBe(true);
    expect(isVisibleIn(3, justWrapped)).toBe(false);
  });
});

describe('fence', () => {
  it('knows no transaction while no count is open', () => {
    fence.close();
    expect(fence.sawChange(1, 'org-a')).toBe(false);
    expect(fence.mode).toBeNull();
  });

  // A change the recount saw and the fence does not claim counts twice; one the recount did not see and the fence claims counts never.
  it.each([
    { covers: 'one organization', organizationIds: ['org-a'], of: 'org-a', xid: 101, saw: true },
    { covers: 'one organization', organizationIds: ['org-a'], of: 'org-a', xid: 110, saw: false },
    { covers: 'one organization', organizationIds: ['org-a'], of: 'org-b', xid: 101, saw: false },
    { covers: 'one organization', organizationIds: ['org-a'], of: null, xid: 101, saw: false },
    { covers: 'two organizations', organizationIds: ['org-a', 'org-b'], of: 'org-b', xid: 101, saw: true },
    { covers: 'two organizations', organizationIds: ['org-a', 'org-b'], of: 'org-b', xid: 103, saw: false },
    { covers: 'every organization', organizationIds: null, of: 'org-b', xid: 101, saw: true },
    { covers: 'every organization', organizationIds: null, of: 'org-b', xid: 110, saw: false },
    { covers: 'every organization', organizationIds: null, of: null, xid: 101, saw: true },
  ])('of a recount of $covers saw a change of $of in transaction $xid: $saw', ({ organizationIds, of, xid, saw }) => {
    fence.open('rebuild', '100:110:103', 'fence-1', organizationIds);

    expect(fence.sawChange(xid, of)).toBe(saw);
    fence.close();
  });

  it('adds up what the count already saw, and is passed when its own message arrives', async () => {
    fence.open('verify', '100:110:', 'fence-1', null);
    let passed = false;
    void fence.whenPassed().then((streamPassed) => {
      passed = streamPassed;
    });

    expect(fence.sawChange(101, 'org')).toBe(true);
    expect(fence.sawChange(110, 'org')).toBe(false);
    fence.addCounted(counters({ org: { 'e:c:attachment': 2 } }));
    fence.addCounted(counters({ org: { 'e:c:attachment': -1, 'm:c:total': 1 } }));

    fence.messageArrived('the-id-of-another-count');
    await Promise.resolve();
    expect(passed).toBe(false);

    fence.messageArrived('fence-1');
    await Promise.resolve();
    expect(passed).toBe(true);
    expect(fence.close()).toEqual(counters({ org: { 'e:c:attachment': 1, 'm:c:total': 1 } }));
  });

  it('must not keep a verify waiting whose fence a rebuild took over: it learns that the stream did not pass it', async () => {
    fence.open('verify', '100:110:', 'id-of-the-verify', null);
    const verifyPassed = fence.whenPassed();

    fence.open('rebuild', '120:130:', 'id-of-the-rebuild', null);

    expect(await verifyPassed).toBe(false);
    expect(fence.id).toBe('id-of-the-rebuild');
    // The verify's message still arrives in the stream: it is not the open fence's, and passes nothing.
    fence.messageArrived('id-of-the-verify');
    const rebuildPassed = fence.whenPassed();
    fence.messageArrived('id-of-the-rebuild');
    expect(await rebuildPassed).toBe(true);
    fence.close();
  });

  it('tells whoever waits that a fence was closed before the stream passed it', async () => {
    fence.open('verify', '100:110:', 'fence-1', null);
    const passed = fence.whenPassed();

    fence.close();

    expect(await passed).toBe(false);
    expect(fence.id).toBeNull();
    expect(await fence.whenPassed()).toBe(false);
  });
});

describe('plainCounts and addCounts', () => {
  it('keeps the counts and leaves out the activity times, the frontiers and the signal', () => {
    const deltas = counters({
      org: {
        'e:c:attachment': 2,
        'e:c:h:attachment': 2,
        'm:c:total': 1,
        'e:f:attachment': 40,
        'e:li:h:attachment': 17,
        's:membership.changed': 1,
        sequence: 3,
      },
    });

    expect(plainCounts(deltas)).toEqual(counters({ org: { 'e:c:attachment': 2, 'e:c:h:attachment': 2, 'm:c:total': 1 } }));
  });

  it('takes what was already counted out of a plan', () => {
    const plan = counters({ org: { 'e:c:attachment': 3, 'e:f:attachment': 40 } });
    addCounts(plan, counters({ org: { 'e:c:attachment': 2 } }), -1);

    expect(plan).toEqual(counters({ org: { 'e:c:attachment': 1, 'e:f:attachment': 40 } }));
  });
});

describe('compareSyncCounters', () => {
  const stored = counters({ org: { 'e:c:attachment': 5, 'm:c:total': 3, sequence: 40, 'e:f:attachment': 40, membership: 7 } });

  it('finds nothing when the stored counts plus what the count already saw equal the count', () => {
    // Two creates committed before the snapshot and were recorded after it.
    const counted = counters({ org: { 'e:c:attachment': 7, 'm:c:total': 3, sequence: 40, 'e:f:attachment': 40 } });

    expect(compareSyncCounters(stored, counted, counters({ org: { 'e:c:attachment': 2 } }))).toEqual([]);
  });

  it('must not accept a count that differs, and says by how much', () => {
    const counted = counters({ org: { 'e:c:attachment': 7, 'm:c:total': 2, sequence: 40, 'e:f:attachment': 40 } });

    expect(compareSyncCounters(stored, counted, new Map())).toEqual([
      { channelId: 'org', key: 'e:c:attachment', stored: 5, counted: 7 },
      { channelId: 'org', key: 'm:c:total', stored: 3, counted: 2 },
    ]);
  });

  it('must not accept a sequence counter or a frontier below a value the tables hold', () => {
    const counted = counters({ org: { 'e:c:attachment': 5, 'm:c:total': 3, sequence: 44, 'e:f:attachment': 44 } });

    expect(compareSyncCounters(stored, counted, new Map())).toEqual([
      { channelId: 'org', key: 'sequence', stored: 40, counted: 44 },
      { channelId: 'org', key: 'e:f:attachment', stored: 40, counted: 44 },
    ]);
  });

  it('accepts a sequence counter ahead of the tables: its values went to rows that are gone', () => {
    const counted = counters({ org: { 'e:c:attachment': 5, 'm:c:total': 3, sequence: 31, 'e:f:attachment': 31 } });

    expect(compareSyncCounters(stored, counted, new Map())).toEqual([]);
  });

  it('counts a key the tables give no row for as zero', () => {
    const counted = counters({ org: { 'm:c:total': 3, sequence: 40 } });

    expect(compareSyncCounters(stored, counted, new Map())).toEqual([{ channelId: 'org', key: 'e:c:attachment', stored: 5, counted: 0 }]);
  });

  it('counts a channel without a stored row from zero', () => {
    const counted = counters({ fresh: { 'e:c:attachment': 1, sequence: 9 } });

    expect(compareSyncCounters(new Map(), counted, new Map())).toEqual([
      { channelId: 'fresh', key: 'e:c:attachment', stored: 0, counted: 1 },
      { channelId: 'fresh', key: 'sequence', stored: 0, counted: 9 },
    ]);
  });

  it('leaves the counter row of a channel that is gone alone', () => {
    expect(compareSyncCounters(counters({ gone: { 'e:c:attachment': 4 } }), new Map(), new Map())).toEqual([]);
  });
});

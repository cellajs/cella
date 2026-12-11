// review status:unreviewed

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TransactionBuffer } from '../lib/transaction-buffer';
import type { ParseMessageResult } from '../pipeline/parse-message';
import { mockParseResult } from './factories';

describe('TransactionBuffer', () => {
  let keptChanges: Array<{ lsn: string; result: ParseMessageResult }>;
  let onKeptChanges: (changes: Array<{ lsn: string; result: ParseMessageResult }>) => Promise<void>;
  let buffer: TransactionBuffer;

  beforeEach(() => {
    keptChanges = [];

    onKeptChanges = vi.fn(async (changes: Array<{ lsn: string; result: ParseMessageResult }>) => {
      for (const change of changes) {
        keptChanges.push(change);
      }
    });

    buffer = new TransactionBuffer(onKeptChanges);
  });

  it('buffers changes within a transaction and releases on commit', async () => {
    buffer.onBegin({ tag: 'begin', xid: 1, commitLsn: '0/90', commitTime: BigInt(0) });

    const r1 = mockParseResult({ action: 'create', entityType: 'attachment' });
    const r2 = mockParseResult({ action: 'create', entityType: 'attachment' });
    await buffer.onChange('0/1', r1, 0);
    await buffer.onChange('0/2', r2, 1);

    expect(keptChanges).toHaveLength(0);

    await buffer.onCommit('0/98');

    expect(keptChanges).toHaveLength(2);
  });

  it('keeps a transaction whole however long it takes to arrive', async () => {
    vi.useFakeTimers();
    try {
      buffer.onBegin({ tag: 'begin', xid: 2, commitLsn: '0/90', commitTime: BigInt(0) });
      await buffer.onChange('0/1', mockParseResult({ action: 'create', entityType: 'attachment' }), 0);
      // A million-row transaction takes minutes to stream.
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
      await buffer.onChange('0/2', mockParseResult({ action: 'create', entityType: 'attachment' }), 1);

      expect(onKeptChanges).not.toHaveBeenCalled();

      await buffer.onCommit('0/98');

      expect(onKeptChanges).toHaveBeenCalledTimes(1);
      expect(keptChanges.map((change) => change.lsn)).toEqual(['0/1', '0/2']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('discards a transaction past its limit: it holds nothing more, stays in it, and its commit reports the counts', async () => {
    const small = new TransactionBuffer(onKeptChanges, { maxChanges: 3 });
    small.onBegin({ tag: 'begin', xid: 9, commitLsn: '0/90', commitTime: BigInt(0) });
    for (let index = 0; index < 4; index++)
      await small.onChange(`0/${index}`, mockParseResult({ action: 'create', entityType: 'attachment' }), index);

    // Later changes are only counted: a migration of any size passes through the buffer.
    expect(small.isDiscarding).toBe(true);
    expect(small.isBuffering).toBe(true);
    for (let index = 4; index < 10; index++) small.onDiscardedChange('attachments');

    expect(await small.onCommit('0/98')).toEqual({
      label: 'oversized',
      xid: 9,
      changes: { attachments: 10 },
      committedAt: new Date(0).toISOString(),
    });
    expect(onKeptChanges).not.toHaveBeenCalled();
    expect(small.isBuffering).toBe(false);
  });

  it('discards a transaction its marker declares bulk, counting what it held and what follows per table', async () => {
    buffer.onBegin({ tag: 'begin', xid: 10, commitLsn: '0/90', commitTime: BigInt(0) });
    await buffer.onChange('0/1', mockParseResult({ action: 'create', entityType: 'attachment' }), 0);
    buffer.discard('migrate:20261109_backfill');
    buffer.onDiscardedChange('tenants');
    buffer.onDiscardedChange('tenants');

    expect(await buffer.onCommit('0/98')).toEqual({
      label: 'migrate:20261109_backfill',
      xid: 10,
      changes: { attachments: 1, tenants: 2 },
      committedAt: new Date(0).toISOString(),
    });
    expect(onKeptChanges).not.toHaveBeenCalled();

    buffer.onBegin({ tag: 'begin', xid: 11, commitLsn: '0/A0', commitTime: BigInt(0) });
    await buffer.onChange('0/A1', mockParseResult({ action: 'create', entityType: 'attachment' }), 0);
    expect(await buffer.onCommit('0/A8')).toBeNull();
    expect(keptChanges).toHaveLength(1);
  });

  it('gives each change its transaction commit time, the same on every delivery', async () => {
    // The replication client reports microseconds since the Unix epoch.
    const commitTime = BigInt(Date.parse('2026-10-09T00:00:00.123Z')) * 1000n;

    for (const xid of [7, 8]) {
      buffer.onBegin({ tag: 'begin', xid, commitLsn: '0/90', commitTime });
      await buffer.onChange('0/1', mockParseResult({ action: 'create', entityType: 'attachment' }), 0);
      await buffer.onCommit('0/98');
    }

    expect(keptChanges.map((change) => change.result.activity.createdAt)).toEqual(['2026-10-09T00:00:00.123Z', '2026-10-09T00:00:00.123Z']);
  });

  it('suppresses cascaded child deletes when the parent channel entity is deleted', async () => {
    buffer.onBegin({ tag: 'begin', xid: 42, commitLsn: '0/90', commitTime: BigInt(0) });

    const t1 = mockParseResult({ action: 'delete', entityType: 'attachment', subjectId: 'attachment-1', organizationId: 'org-1' });
    const t2 = mockParseResult({ action: 'delete', entityType: 'attachment', subjectId: 'attachment-2', organizationId: 'org-1' });
    const t3 = mockParseResult({ action: 'delete', entityType: 'attachment', subjectId: 'attachment-3', organizationId: 'org-1' });

    const m1 = mockParseResult({ action: 'delete', resourceType: 'membership', entityType: null, subjectId: 'mem-1', organizationId: 'org-1' });

    const proj = mockParseResult({ action: 'delete', entityType: 'organization', subjectId: 'org-1', organizationId: 'org-1' });

    await buffer.onChange('0/1', t1, 0);
    await buffer.onChange('0/2', t2, 1);
    await buffer.onChange('0/3', t3, 2);
    await buffer.onChange('0/5', m1, 3);
    await buffer.onChange('0/6', proj, 4);

    await buffer.onCommit('0/98');

    expect(keptChanges).toHaveLength(1);
    const kept = keptChanges.map((e) => ({ entityType: e.result.activity.entityType, subjectId: e.result.activity.subjectId }));
    expect(kept).toContainEqual({ entityType: 'organization', subjectId: 'org-1' });
  });

  it('does not suppress deletes from different channel entities', async () => {
    buffer.onBegin({ tag: 'begin', xid: 43, commitLsn: '0/90', commitTime: BigInt(0) });

    const proj = mockParseResult({ action: 'delete', entityType: 'organization', subjectId: 'org-1', organizationId: 'org-1' });

    const t1 = mockParseResult({ action: 'delete', entityType: 'attachment', subjectId: 'attachment-99', organizationId: 'org-other' });

    const t2 = mockParseResult({ action: 'delete', entityType: 'attachment', subjectId: 'attachment-1', organizationId: 'org-1' });

    await buffer.onChange('0/1', proj, 0);
    await buffer.onChange('0/2', t1, 1);
    await buffer.onChange('0/3', t2, 2);

    await buffer.onCommit('0/98');

    expect(keptChanges).toHaveLength(2);
    expect(keptChanges[0].result.activity.subjectId).toBe('org-1');
    expect(keptChanges[1].result.activity.subjectId).toBe('attachment-99');
  });

  it('does not suppress non-delete changes even in cascade transactions', async () => {
    buffer.onBegin({ tag: 'begin', xid: 44, commitLsn: '0/90', commitTime: BigInt(0) });

    const update = mockParseResult({ action: 'update', entityType: 'attachment', subjectId: 'attachment-1' });
    const proj = mockParseResult({ action: 'delete', entityType: 'organization', subjectId: 'org-1', organizationId: 'org-1' });

    await buffer.onChange('0/1', update, 0);
    await buffer.onChange('0/2', proj, 1);

    await buffer.onCommit('0/98');

    expect(keptChanges).toHaveLength(2);
  });

  it('suppresses cascaded deletes via org-level cascade', async () => {
    buffer.onBegin({ tag: 'begin', xid: 45, commitLsn: '0/90', commitTime: BigInt(0) });

    const org = mockParseResult({ action: 'delete', entityType: 'organization', subjectId: 'org-1' });
    const t1 = mockParseResult({ action: 'delete', entityType: 'attachment', subjectId: 'attachment-1', organizationId: 'org-1' });
    const m1 = mockParseResult({ action: 'delete', resourceType: 'membership', entityType: null, subjectId: 'mem-1', organizationId: 'org-1' });

    await buffer.onChange('0/1', org, 0);
    await buffer.onChange('0/2', t1, 1);
    await buffer.onChange('0/3', m1, 2);

    await buffer.onCommit('0/98');

    expect(keptChanges).toHaveLength(1);
    expect(keptChanges[0].result.activity.subjectId).toBe('org-1');
  });

  it('must not count suppressed deletes towards the limit: a cascade larger than it leaves one change', async () => {
    const small = new TransactionBuffer(onKeptChanges, { maxChanges: 3 });
    small.onBegin({ tag: 'begin', xid: 100, commitLsn: '0/90', commitTime: BigInt(0) });
    await small.onChange('0/0', mockParseResult({ action: 'delete', entityType: 'organization', subjectId: 'org-1' }), 0);

    // Far more cascaded deletes than `maxChanges`: each is dropped on arrival and none is held.
    for (let i = 0; i < 50; i++) {
      await small.onChange(
        `0/${i + 1}`,
        mockParseResult({ action: 'delete', entityType: 'attachment', subjectId: `attachment-${i}`, organizationId: 'org-1' }),
        i + 1,
      );
    }
    await small.onCommit('0/98');

    expect(keptChanges).toHaveLength(1);
    expect(keptChanges[0].result.activity.entityType).toBe('organization');
  });

  it('suppresses child deletes that arrive before parent channel entity delete', async () => {
    buffer.onBegin({ tag: 'begin', xid: 101, commitLsn: '0/90', commitTime: BigInt(0) });

    const t1 = mockParseResult({ action: 'delete', entityType: 'attachment', subjectId: 'attachment-1', organizationId: 'org-1' });
    const t2 = mockParseResult({ action: 'delete', entityType: 'attachment', subjectId: 'attachment-2', organizationId: 'org-1' });
    const proj = mockParseResult({ action: 'delete', entityType: 'organization', subjectId: 'org-1', organizationId: 'org-1' });

    await buffer.onChange('0/1', t1, 0);
    await buffer.onChange('0/2', t2, 1);
    await buffer.onChange('0/3', proj, 2);

    await buffer.onCommit('0/98');

    // The second pass at commit catches the child deletes.
    expect(keptChanges).toHaveLength(1);
    expect(keptChanges[0].result.activity.entityType).toBe('organization');
  });

  it('hands on a transaction of two types whole, as an organization created with its membership is', async () => {
    buffer.onBegin({ tag: 'begin', xid: 48, commitLsn: '0/90', commitTime: BigInt(0) });
    await buffer.onChange('0/1', mockParseResult({ action: 'create', entityType: 'organization', subjectId: 'org-1' }), 0);
    await buffer.onChange('0/2', mockParseResult({ action: 'create', resourceType: 'membership', entityType: null, subjectId: 'mem-1' }), 1);
    await buffer.onCommit('0/98');

    expect(onKeptChanges).toHaveBeenCalledTimes(1);
    expect(keptChanges.map((change) => change.lsn)).toEqual(['0/1', '0/2']);
  });

  it('hands on a single-change transaction once', async () => {
    buffer.onBegin({ tag: 'begin', xid: 46, commitLsn: '0/90', commitTime: BigInt(0) });

    const result = mockParseResult({ action: 'create', entityType: 'attachment' });
    await buffer.onChange('0/1', result, 0);

    await buffer.onCommit('0/98');

    expect(keptChanges).toHaveLength(1);
    expect(onKeptChanges).toHaveBeenCalledTimes(1);
  });

  it('handles empty transactions gracefully', async () => {
    buffer.onBegin({ tag: 'begin', xid: 47, commitLsn: '0/90', commitTime: BigInt(0) });
    await buffer.onCommit('0/98');

    expect(keptChanges).toHaveLength(0);
  });
});

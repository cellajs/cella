// review:reviewed by:flipvanhaaren (2026-12-13, e8e55f20)

import { describe, expect, it } from 'vitest';
import { type PipelineSnapshot, pipelineFindings } from '../cdc-checks';

describe('pipelineFindings', () => {
  const snapshot = (activities: number, counts: Record<string, number>): PipelineSnapshot => ({ activities, counts, transactions: 0, walBytes: 0 });
  const before = snapshot(1000, { 'e:c:attachment': 500 });

  it('accepts a run whose rows CDC all recorded', () => {
    const after = snapshot(1200, { 'e:c:attachment': 500 });
    const counters = { 'bench.rows_written': 200, 'bench.rows_created.attachment': 100, 'bench.rows_deleted.attachment': 100 };
    expect(pipelineFindings(before, after, counters)).toEqual([]);
  });

  it('reports rows CDC did not record', () => {
    const after = snapshot(1190, { 'e:c:attachment': 500 });
    expect(pipelineFindings(before, after, { 'bench.rows_written': 200 })).toEqual(['200 rows were written, CDC recorded 190 activities']);
  });

  it('reports an entity count that drifted from the rows created and deleted', () => {
    const after = snapshot(1150, { 'e:c:attachment': 548 });
    const counters = { 'bench.rows_written': 150, 'bench.rows_created.attachment': 100, 'bench.rows_deleted.attachment': 50 };
    expect(pipelineFindings(before, after, counters)).toEqual(['the attachment count should be 550, the counter says 548']);
  });

  it('leaves a run alone whose scenario counts no rows', () => {
    expect(pipelineFindings(before, snapshot(1232, {}), { 'yjs.keystrokes': 80 })).toEqual([]);
  });
});

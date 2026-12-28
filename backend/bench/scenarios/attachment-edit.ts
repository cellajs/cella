// review:reviewed by:flipvanhaaren (2026-12-13, 6d8a325c)

import { defineScenario } from '@cellajs/cli/bench';
import { attachmentEdit, attachmentProduct } from '../attachment-requests';
import { benchUser } from '../bench-user';
import { editStored } from '../sync/product';

/** The phases step up past what a laptop handles. */
export default defineScenario({
  description: 'how many edits per second the write path takes, one rename per request',
  phases: [
    { name: 'hold 25', duration: 10, arrivalRate: 25 },
    { name: 'hold 50', duration: 10, arrivalRate: 50 },
    { name: 'hold 75', duration: 10, arrivalRate: 75 },
    { name: 'hold 100', duration: 10, arrivalRate: 100 },
  ],
  counters: ['bench.rows_written'],
  checks: { maxErrorShare: 1, thresholds: { 'http.response_time.p95': 3000 } },
  async vu(vu) {
    const { cookie, userIndex } = benchUser(vu.index);
    for (let i = 0; i < 20; i++) {
      const { path, json, value } = attachmentEdit(userIndex);
      const res = await vu.http.patch(path, { json, headers: { cookie }, name: 'PATCH /attachments/:id' });
      if (editStored(res, attachmentProduct, value)) vu.counter('bench.rows_written');
      await vu.think(50);
    }
  },
});

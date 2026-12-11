// review status:unreviewed

import { defineScenario } from '@cellajs/cli/bench';
import { attachmentEdit } from '../attachment-requests';
import { benchUser } from '../bench-user';

/** Measures how many edits per second the mutation path takes, stepping up past what a laptop handles. */
export default defineScenario({
  description: 'the write path under a step-up, one rename per request',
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
      const { path, json } = attachmentEdit(userIndex);
      const res = await vu.http.patch(path, { json, headers: { cookie }, name: 'PATCH /attachments/:id' });
      if (res.status === 200) vu.counter('bench.rows_written');
      await vu.think(50);
    }
  },
});

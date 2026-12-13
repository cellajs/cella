// review:flipvanhaaren status:reviewed (2026-12-13, 273cc3fd)

import { defineScenario } from '@cellajs/cli/bench';
import { benchUser } from '../bench-user';
import { attachmentId, benchOrgPath } from '../seeds/ids';

/** A stampede on one row, like a link many open at once: each read loads the row, its writers and its view count. */
export default defineScenario({
  description: 'what many signed-in readers of one row at once cost the detail route',
  phases: [
    { name: 'warm up', duration: 5, arrivalRate: 10 },
    { name: 'stampede', duration: 0.5, arrivalCount: 300 },
  ],
  checks: { maxErrorShare: 1, thresholds: { 'http.response_time.p95': 500, 'http.response_time.p99': 1000 } },
  async vu(vu) {
    const { cookie } = benchUser(vu.index);
    for (let i = 0; i < 10; i++) {
      await vu.http.get(`${benchOrgPath}/attachments/${attachmentId(0)}`, { headers: { cookie }, name: 'GET /attachments/:id' });
    }
  },
});

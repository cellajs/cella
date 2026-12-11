// review status:unreviewed

import { defineScenario } from '@cellajs/cli/bench';
import { benchUser } from '../bench-user';

/** Measures the guard chain alone: `/me` reads nothing beyond the session and memberships the guards cache. */
export default defineScenario({
  description: 'the cheapest signed-in request, GET /me, repeated',
  phases: [
    { name: 'ramp up', duration: 10, arrivalRate: 50 },
    { name: 'sustained', duration: 15, arrivalRate: 100 },
  ],
  checks: { thresholds: { 'http.response_time.p95': 500, 'http.response_time.p99': 1000 } },
  async vu(vu) {
    const { cookie } = benchUser(vu.index);
    for (let i = 0; i < 20; i++) {
      await vu.http.get('/me', { headers: { cookie }, name: 'GET /me' });
      await vu.think(10);
    }
  },
});

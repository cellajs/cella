// review:flipvanhaaren status:reviewed (2026-12-13, e8d6b483)

import { defineScenario } from '@cellajs/cli/bench';
import { benchUser } from '../bench-user';

/** `/me` reads nothing beyond the session and memberships the guards cache. */
export default defineScenario({
  description: 'what the guard chain alone costs: GET /me, the cheapest signed-in request, repeated',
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

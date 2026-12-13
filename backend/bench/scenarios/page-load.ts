// review:flipvanhaaren status:reviewed (2026-12-13, 0fe06d0b)

import { defineScenario } from '@cellajs/cli/bench';
import { benchUser } from '../bench-user';
import { benchOrgPath } from '../seeds/ids';

/** The attachment list is a product read in an RLS transaction. */
export default defineScenario({
  description: 'how the read path holds when every visitor opens an organization, a product list included',
  phases: [
    { name: 'hold 10', duration: 10, arrivalRate: 10 },
    { name: 'hold 15', duration: 10, arrivalRate: 15 },
    { name: 'hold 20', duration: 15, arrivalRate: 20 },
  ],
  checks: { maxErrorShare: 1, thresholds: { 'http.response_time.p95': 500, 'http.response_time.p99': 1000 } },
  async vu(vu) {
    const { cookie } = benchUser(vu.index);
    const headers = { cookie };
    for (let i = 0; i < 15; i++) {
      await vu.http.get('/me', { headers, name: 'GET /me' });
      await vu.http.get('/me/memberships', { headers, name: 'GET /me/memberships' });
      await vu.http.get('/tenants/-/organizations', { headers, name: 'GET /tenants/-/organizations' });
      await vu.http.get(`${benchOrgPath}/attachments?maxPageSize=40`, { headers, name: 'GET /attachments' });
      await vu.think(100);
    }
  },
});

// review:flipvanhaaren status:reviewed (2026-12-13, acb28e18)

import { defineScenario } from '@cellajs/cli/bench';
import { attachmentProduct } from '../attachment-requests';
import { scenarioSettings } from '../constants';
import { catchupCounters, catchupHistograms, runCatchup } from '../sync/catchup';

export default defineScenario({
  description: 'how long until every client has caught up after every stream ended at once, as on a deploy',
  counters: catchupCounters,
  histograms: catchupHistograms,
  primary: 'sync.caught_up_ms.p95',
  checks: {
    maxErrorShare: 0,
    expect: ['sync.range_fetches'],
    forbid: ['sync.not_caught_up', 'sync.heard_while_away', 'bench.rows_diverged', 'sse.errors'],
  },
  run: (vu) => runCatchup(vu, attachmentProduct, scenarioSettings.catchup),
});

// review:flipvanhaaren status:reviewed (2026-12-13, 8874a432)

import { defineScenario } from '@cellajs/cli/bench';
import { attachmentProduct } from '../attachment-requests';
import { scenarioSettings } from '../constants';
import { propagationCounters, propagationHistograms, runPropagation } from '../sync/propagation';

export default defineScenario({
  description: 'how long until a reader viewing the channel holds an edit, with the stack at rest',
  counters: propagationCounters,
  histograms: propagationHistograms,
  primary: 'sync.visible_ms.p95',
  checks: { maxErrorShare: 0, expect: ['sync.range_fetches'], forbid: ['sync.lost', 'bench.rows_diverged', 'sse.errors'] },
  run: (vu) => runPropagation(vu, attachmentProduct, { ...scenarioSettings.propagation, loadPerSecond: 0 }),
});

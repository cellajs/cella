// review:flipvanhaaren status:reviewed (2026-12-13, c1468744)

import { defineScenario } from '@cellajs/cli/bench';
import { attachmentProduct } from '../attachment-requests';
import { scenarioSettings } from '../constants';
import { propagationCounters, propagationHistograms, runPropagation } from '../sync/propagation';

/** `edit-propagation` without pauses, while background writers edit other rows. */
export default defineScenario({
  description: 'how late an edit reaches a reader while others write',
  counters: propagationCounters,
  histograms: propagationHistograms,
  primary: 'sync.visible_ms.p95',
  checks: { maxErrorShare: 0, expect: ['sync.range_fetches'], forbid: ['sync.lost', 'bench.rows_diverged', 'sse.errors'] },
  run: (vu) => runPropagation(vu, attachmentProduct, { ...scenarioSettings.propagation, gapMs: 0 }),
});

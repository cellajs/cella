// review:flipvanhaaren status:reviewed (2026-12-13, 7ad4b7d5)

import { defineScenario } from '@cellajs/cli/bench';
import { attachmentProduct } from '../attachment-requests';
import { scenarioSettings } from '../constants';
import { largeList } from '../seeds/large-list.bench';
import { listCounters, listHistograms, runListRead } from '../sync/list-read';

/** Reads the organization `seeds/large-list.bench.ts` seeds. */
export default defineScenario({
  description: 'what a fresh client pays to read a whole large list, as fetchAllPages does',
  counters: listCounters,
  histograms: listHistograms,
  primary: 'sync.full_list_ms.p95',
  checks: { maxErrorShare: 0, forbid: ['sync.list_incomplete', 'bench.rows_diverged', 'sse.errors'] },
  run: (vu) => runListRead(vu, attachmentProduct, largeList, scenarioSettings.listRead),
});

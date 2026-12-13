// review:flipvanhaaren status:reviewed (2026-12-13, 577b68e1)

import { defineScenario } from '@cellajs/cli/bench';
import { attachmentProduct } from '../attachment-requests';
import { scenarioSettings } from '../constants';
import { replayCounters, replayHistograms, runReplay } from '../sync/replay';

/** With `--rtt`, the drain shows what one round trip per replayed write costs a user. */
export default defineScenario({
  description: 'whether a queue of offline edits merges by last writer wins, and what its drain costs per write',
  counters: replayCounters,
  histograms: replayHistograms,
  primary: 'sync.replay_write_ms.p95',
  checks: {
    maxErrorShare: 0,
    expect: ['sync.range_fetches'],
    forbid: ['sync.lww_violations', 'sync.replay_refused', 'bench.rows_diverged', 'sse.errors'],
  },
  run: (vu) => runReplay(vu, attachmentProduct, scenarioSettings.replay),
});

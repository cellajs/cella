// review:flipvanhaaren status:reviewed (2026-12-13, ca596040)

import { defineScenario } from '@cellajs/cli/bench';
import { attachmentProduct } from '../attachment-requests';
import { revocationCounters, revocationHistograms, runRevocation } from '../sync/revocation';

/** The removed member's refused reads count among the run's few responses, hence `maxRejectedShare: 20`. */
export default defineScenario({
  description: 'whether a removed member stops hearing and reading the organization while others write',
  counters: revocationCounters,
  histograms: revocationHistograms,
  primary: 'sync.revoke_signal_ms.p95',
  checks: {
    maxErrorShare: 0,
    maxRejectedShare: 20,
    expect: ['sync.bystander_frames'],
    forbid: ['sync.frames_after_revoke', 'sync.reads_after_revoke', 'sync.revoke_unheard', 'sse.errors'],
  },
  run: (vu) => runRevocation(vu, attachmentProduct),
});

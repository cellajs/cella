// review:flipvanhaaren status:reviewed (2026-12-13, 7b96da35)

import { defineScenario } from '@cellajs/cli/bench';
import { attachmentProduct } from '../attachment-requests';
import { scenarioSettings } from '../constants';
import { yjsCounters, yjsHistograms } from '../yjs/client';
import { runYjsTyping } from '../yjs/typing';

export default defineScenario({
  description: 'how the Yjs relay holds under people typing together',
  counters: yjsCounters,
  histograms: yjsHistograms,
  primary: 'yjs.peer_latency_ms.p95',
  checks: {
    maxErrorShare: 0,
    expect: ['yjs.keystrokes', 'yjs.materializations'],
    forbid: ['yjs.unsaved_frames', 'yjs.docs_not_persisted', 'yjs.docs_diverged', 'yjs.close.4001'],
  },
  run: (vu) => runYjsTyping(vu, attachmentProduct, scenarioSettings.yjsTyping),
});

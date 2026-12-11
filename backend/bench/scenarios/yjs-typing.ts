// review status:unreviewed

import { defineScenario } from '@cellajs/cli/bench';
import { formatYjsTypingReport, runYjsTyping, YJS_HISTOGRAMS, yjsTypingOptions } from '../yjs-typing';

const sumOf = (counters: Record<string, number>, prefix: string) =>
  Object.entries(counters).reduce((sum, [name, n]) => (name.startsWith(prefix) ? sum + n : sum), 0);

/**
 * The relay saves a document `yjsCleanupDelayMs` after its last client leaves: wait that long before a run whose
 * activity count must be exact.
 */
export default defineScenario({
  description: 'documents x typing clients on the relay; peer and Saved latency, pg_notify, materializations, fan-out',
  counters: [
    'yjs.keystrokes',
    'yjs.notifications',
    'yjs.materializations',
    'yjs.sse_changes',
    'yjs.unsaved_frames',
    'yjs.docs_not_persisted',
    'yjs.docs_diverged',
    'yjs.closes',
    'yjs.close.4001',
    'yjs.connection_errors',
    'yjs.sse_errors',
    'yjs.reconnects',
    'yjs.token_renewals',
  ],
  histograms: YJS_HISTOGRAMS,
  primary: 'yjs.peer_latency_ms.p95',
  checks: {
    maxErrorShare: 0,
    expect: ['yjs.keystrokes', 'yjs.materializations'],
    forbid: ['yjs.unsaved_frames', 'yjs.docs_not_persisted', 'yjs.docs_diverged', 'yjs.close.4001'],
  },
  async run(ctx) {
    const report = await runYjsTyping(yjsTypingOptions(ctx.short), {
      histogram: (name, ms) => ctx.histogram(name, ms),
      keystroke: () => ctx.counter('yjs.keystrokes'),
      client: () => ctx.client(),
    });
    ctx.counter('yjs.notifications', report.notify.total);
    ctx.counter('yjs.materializations', report.materialize.total);
    ctx.counter('yjs.sse_changes', report.sse.total);
    ctx.counter('yjs.unsaved_frames', report.end.unsavedFrames ?? 0);
    ctx.counter('yjs.docs_not_persisted', report.end.docsNotPersisted);
    ctx.counter('yjs.docs_diverged', report.end.docsDiverged);
    ctx.counter('yjs.closes', sumOf(report.counters, 'yjs.close.'));
    ctx.counter('yjs.close.4001', report.counters['yjs.close.4001'] ?? 0);
    ctx.counter('yjs.connection_errors', sumOf(report.counters, 'yjs.connection_error'));
    ctx.counter('yjs.sse_errors', sumOf(report.counters, 'sse.error'));
    ctx.counter('yjs.reconnects', report.counters['yjs.reconnects'] ?? 0);
    ctx.counter('yjs.token_renewals', report.counters['yjs.token_renewals'] ?? 0);
    ctx.log(formatYjsTypingReport(report));
    ctx.attach('yjs-typing', report);
  },
});

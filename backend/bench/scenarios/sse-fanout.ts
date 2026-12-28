// review:reviewed by:flipvanhaaren (2026-12-13, 915795cd)

import { performance } from 'node:perf_hooks';
import { defineScenario } from '@cellajs/cli/bench';
import { attachmentEdit, attachmentProduct } from '../attachment-requests';
import { benchUser } from '../bench-user';
import { scenarioSettings } from '../constants';
import { createSyncClient, syncCounters, syncHistograms } from '../sync/client';
import { editStored } from '../sync/product';

/** VU indexes of subscribers with an open stream; an edit waits only for those open when it is sent. */
const listening = new Set<number>();
/** The timed edit of each row by row id, until every subscriber that was listening has heard it. */
const edits = new Map<string, { sentAt: number; waiting: Set<number> }>();

/** Subscribers read each announcement in the slot the frontend's scheduler takes in the server's jitter window. */
export default defineScenario({
  description: 'how long until every subscriber of an organization has heard of a change and can fetch it',
  phases: [
    { name: 'ramp subscribers', duration: 10, arrivalRate: 8 },
    { name: 'hold with writes', duration: 20, arrivalRate: 12 },
  ],
  counters: [...syncCounters, 'bench.rows_written'],
  histograms: [...syncHistograms, 'sync.heard_ms', 'sync.all_heard_ms'],
  primary: 'sync.fetch_ms.p95',
  checks: { maxErrorShare: 5, expect: ['sse.changes', 'sync.range_fetches'], forbid: ['sse.errors'] },
  roles: [
    {
      name: 'subscriber',
      weight: 9,
      async vu(vu) {
        const { cookie } = benchUser(vu.index);
        const client = createSyncClient({
          client: vu,
          cookie,
          product: attachmentProduct,
          mode: scenarioSettings.sseFanout.mode,
          metrics: vu,
          onChange(change, at) {
            for (const { subjectId } of change.rows ?? []) {
              const edit = edits.get(subjectId);
              if (!edit?.waiting.delete(vu.index)) continue;
              vu.histogram('sync.heard_ms', at - edit.sentAt);
              if (edit.waiting.size > 0) continue;
              vu.histogram('sync.all_heard_ms', at - edit.sentAt);
              edits.delete(subjectId);
            }
          },
        });
        await client.connect();
        listening.add(vu.index);
        try {
          await vu.think(scenarioSettings.sseFanout.holdMs).catch(() => {});
        } finally {
          listening.delete(vu.index);
          for (const [rowId, edit] of edits) if (edit.waiting.delete(vu.index) && edit.waiting.size === 0) edits.delete(rowId);
          // Makes a queued read before the VU ends, like a tab does when it hides.
          await client.disconnect({ flush: true });
        }
      },
    },
    {
      name: 'writer',
      weight: 1,
      async vu(vu) {
        const { cookie, userIndex } = benchUser(vu.index);
        const rowId = attachmentProduct.rowId(userIndex % attachmentProduct.total);
        for (let i = 0; i < 20; i++) {
          const edit = attachmentEdit(userIndex);
          // The row's next frame belongs to an edit someone still waits for: a second edit of the row is not timed.
          const timed = listening.size > 0 && !edits.has(rowId);
          if (timed) edits.set(rowId, { sentAt: performance.now(), waiting: new Set(listening) });
          const res = await vu.http.patch(edit.path, { json: edit.json, headers: { cookie }, name: 'PATCH /attachments/:id' });
          if (editStored(res, attachmentProduct, edit.value)) vu.counter('bench.rows_written');
          else if (timed) edits.delete(rowId);
          await vu.think(500);
        }
      },
    },
  ],
});

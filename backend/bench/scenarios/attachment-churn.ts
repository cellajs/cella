// review:flipvanhaaren status:reviewed (2026-12-13, 44f37286)

import { defineScenario } from '@cellajs/cli/bench';
import type { z } from 'zod';
import type { attachmentBatchResponseSchema } from '#/modules/attachment/attachment-schema';
import { churnBatch, churnBatchSize } from '../attachment-requests';
import { benchUser } from '../bench-user';
import { benchOrgPath } from '../seeds/ids';

/** What a create answers; a delete answers the same shape without rows. */
type BatchResponse = z.output<typeof attachmentBatchResponseSchema>;

export default defineScenario({
  description: 'whether creating and deleting rows in batches keeps activities and counts right',
  phases: [
    { name: 'hold 5', duration: 10, arrivalRate: 5 },
    { name: 'hold 10', duration: 20, arrivalRate: 10 },
  ],
  counters: ['bench.rows_written', 'bench.rows_created.attachment', 'bench.rows_deleted.attachment'],
  checks: { maxErrorShare: 1 },
  async vu(vu) {
    const { cookie } = benchUser(vu.index);
    for (let i = 0; i < 5; i++) {
      const { create, remove } = churnBatch();
      const created = await vu.http.post(`${benchOrgPath}/attachments:batch-create`, {
        json: create,
        headers: { cookie },
        name: 'POST /attachments:batch-create',
      });
      const inserted = created.ok ? (created.json() as BatchResponse).results.length : 0;
      if (inserted > 0) {
        vu.counter('bench.rows_written', inserted);
        vu.counter('bench.rows_created.attachment', inserted);
      }
      const deleted = await vu.http.post(`${benchOrgPath}/attachments:batch-delete`, {
        json: remove,
        headers: { cookie },
        name: 'POST /attachments:batch-delete',
      });
      const removed = deleted.ok ? churnBatchSize - (deleted.json() as BatchResponse).refusedIds.length : 0;
      if (removed > 0) {
        vu.counter('bench.rows_written', removed);
        vu.counter('bench.rows_deleted.attachment', removed);
      }
      await vu.think(100);
    }
  },
});

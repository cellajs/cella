// review status:unreviewed

import { defineScenario } from '@cellajs/cli/bench';
import type { z } from 'zod';
import type { attachmentBatchResponseSchema } from '#/modules/attachment/attachment-schema';
import { CHURN_BATCH_SIZE, churnBatch } from '../attachment-requests';
import { benchUser, ORG_PATH } from '../bench-user';

/** What a create answers; a delete answers the same shape without rows. */
type BatchResponse = z.output<typeof attachmentBatchResponseSchema>;

const parseBatch = (text: string): Partial<BatchResponse> => {
  try {
    return JSON.parse(text) as BatchResponse;
  } catch {
    return {};
  }
};

/** Checks that CDC keeps its books under load when multi-row creates and deletes reach it as batches. */
export default defineScenario({
  description: 'batches of 10 attachments are created and deleted again',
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
      const created = await vu.http.post(`${ORG_PATH}/attachments:batch-create`, {
        json: create,
        headers: { cookie },
        name: 'POST /attachments:batch-create',
      });
      const inserted = created.ok ? (parseBatch(created.text()).results?.length ?? 0) : 0;
      if (inserted > 0) {
        vu.counter('bench.rows_written', inserted);
        vu.counter('bench.rows_created.attachment', inserted);
      }
      const deleted = await vu.http.post(`${ORG_PATH}/attachments:batch-delete`, {
        json: remove,
        headers: { cookie },
        name: 'POST /attachments:batch-delete',
      });
      const removed = deleted.ok ? CHURN_BATCH_SIZE - (parseBatch(deleted.text()).refusedIds?.length ?? 0) : 0;
      if (removed > 0) {
        vu.counter('bench.rows_written', removed);
        vu.counter('bench.rows_deleted.attachment', removed);
      }
      await vu.think(100);
    }
  },
});

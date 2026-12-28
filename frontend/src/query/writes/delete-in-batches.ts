// review:unreviewed

import type { BatchRejections } from 'sdk';
import { batchDeleteMax } from 'shared/api-constants';

// Tracks completed batches per `items` array so retries resume where the previous attempt stopped.
const progressByItems = new WeakMap<object, Required<BatchRejections> & { count: number }>();

/** Sends `items` sequentially in chunks of `batchDeleteMax` and aggregates rejections; retries resume mid-array. */
export async function deleteInBatches<TItem>(items: TItem[], send: (batch: TItem[]) => Promise<BatchRejections>): Promise<Required<BatchRejections>> {
  const progress = progressByItems.get(items) ?? { count: 0, rejectedIds: [], rejectionReasons: {} };
  progressByItems.set(items, progress);

  while (progress.count < items.length) {
    const { rejectedIds, rejectionReasons = {} } = await send(items.slice(progress.count, progress.count + batchDeleteMax));
    progress.count += batchDeleteMax;
    progress.rejectedIds.push(...rejectedIds);
    for (const [reason, ids] of Object.entries(rejectionReasons)) {
      progress.rejectionReasons[reason] = [...(progress.rejectionReasons[reason] ?? []), ...ids];
    }
  }
  return { rejectedIds: progress.rejectedIds, rejectionReasons: progress.rejectionReasons };
}

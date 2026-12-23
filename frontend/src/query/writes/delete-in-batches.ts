// review:unreviewed

import { batchDeleteMax } from 'shared/sync/sync-pace';

/** Rejected row ids and per-reason groupings returned by a batch delete. */
export interface BatchRejections {
  rejectedIds: string[];
  rejectionReasons: Record<string, string[]>;
}

// Tracks completed batches per `items` array so retries resume where the previous attempt stopped.
const progressByItems = new WeakMap<object, BatchRejections & { count: number }>();

/** Sends `items` sequentially in chunks of `batchDeleteMax` and aggregates rejections; retries resume mid-array. */
export async function deleteInBatches<TItem>(
  items: TItem[],
  send: (batch: TItem[]) => Promise<Pick<BatchRejections, 'rejectedIds'> & Partial<BatchRejections>>,
): Promise<BatchRejections> {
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

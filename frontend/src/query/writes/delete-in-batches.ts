// review:unreviewed

import { batchDeleteMax } from 'shared/sync/sync-pace';

/** Rejected row ids and per-reason groupings returned by a batch delete. */
export interface BatchRefusals {
  refusedIds: string[];
  refusalReasons: Record<string, string[]>;
}

// Tracks completed batches per `items` array so retries resume where the previous attempt stopped.
const answered = new WeakMap<object, BatchRefusals & { count: number }>();

/** Sends `items` sequentially in chunks of `batchDeleteMax` and aggregates rejections; retries resume mid-array. */
export async function deleteInBatches<TItem>(
  items: TItem[],
  send: (batch: TItem[]) => Promise<Pick<BatchRefusals, 'refusedIds'> & Partial<BatchRefusals>>,
): Promise<BatchRefusals> {
  const progress = answered.get(items) ?? { count: 0, refusedIds: [], refusalReasons: {} };
  answered.set(items, progress);

  while (progress.count < items.length) {
    const { refusedIds, refusalReasons = {} } = await send(items.slice(progress.count, progress.count + batchDeleteMax));
    progress.count += batchDeleteMax;
    progress.refusedIds.push(...refusedIds);
    for (const [reason, ids] of Object.entries(refusalReasons)) {
      progress.refusalReasons[reason] = [...(progress.refusalReasons[reason] ?? []), ...ids];
    }
  }
  return { refusedIds: progress.refusedIds, refusalReasons: progress.refusalReasons };
}

// review:unreviewed

import { batchDeleteMax } from 'shared/sync/sync-pace';

/** The rows a batch delete refused: their ids, and the ids by reason code. */
export interface BatchRefusals {
  refusedIds: string[];
  refusalReasons: Record<string, string[]>;
}

/** The batches of an `items` array the server answered, and what they refused. */
const answered = new WeakMap<object, BatchRefusals & { count: number }>();

/**
 * Sends `items` in requests of at most `batchDeleteMax`, one after another, and answers the refusals of all of them.
 * A retry with the same array goes on after the batches the server answered.
 */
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

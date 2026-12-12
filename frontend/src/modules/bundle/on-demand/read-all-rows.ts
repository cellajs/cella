// review status:unreviewed

import type { ProductEntityType } from 'shared';
import { isUnpublishedDraft } from 'shared/published-rows';
import { asRecord } from 'shared/utils/as-record';
import { getEntityRangeFetch, rangeChunkSize, rowOutsideRange, seqOf } from '~/query/lists/entity-query-registry';
import { readRequest } from '~/query/lists/read-whole-list';
import type { RowBase } from '~/query/lists/types';
import type { QueryOrgContext } from '~/query/types';

type RowScope = QueryOrgContext & {
  /** Narrows the read to this channel's subtree; without it, the read covers the whole organization. */
  channelId?: string;
};

interface ReadAllRowsOptions {
  signal: AbortSignal;
  /** Called after each chunk with the number of live rows read so far. */
  onProgress?: (rows: number) => void;
}

/** Chunks one read takes at most: steady writes can keep adding rows ahead of the read. */
const maxChunks = 1000;

// Past every position the scope will have: the read ends at its first chunk that is not full
const endOfRange = Number.MAX_SAFE_INTEGER;

/** Before every row: a row CDC has not stamped holds a seq of its own below 0. */
const beforeEveryRow = Number.MIN_SAFE_INTEGER;

/** True for a deleted row or a draft: an export holds only rows others read too. */
export const isGone = (row: RowBase) => {
  const { deletedAt } = asRecord(row);
  return (typeof deletedAt === 'string' && deletedAt.length > 0) || isUnpublishedDraft(asRecord(row));
};

/** Reads every live row of `entityType` the caller can read in `scope`, without touching the query cache. */
export async function readAllRows(entityType: ProductEntityType, scope: RowScope, { signal, onProgress }: ReadAllRowsOptions): Promise<RowBase[]> {
  const rangeFetch = getEntityRangeFetch(entityType);
  if (!rangeFetch) throw new Error(`${entityType} registers no range read`);

  const rows = new Map<string, RowBase>();
  let afterSeq = beforeEveryRow;
  for (let chunks = 0; ; chunks++) {
    if (chunks >= maxChunks) throw new Error(`${entityType} kept changing: its read found no end in ${maxChunks} chunks of ${rangeChunkSize} rows`);
    const query = { afterSeq, untilSeq: endOfRange, maxPageSize: rangeChunkSize };
    const { results } = await readRequest(() => rangeFetch({ ...scope, query }), signal);
    if (rowOutsideRange(results, query)) throw new Error(`A range read of ${entityType} answered rows outside its range`);

    // A row changed during the read comes again later: the last read wins, and a deletion or draft drops it
    for (const row of results) {
      if (isGone(row)) rows.delete(row.id);
      else rows.set(row.id, row);
    }
    onProgress?.(rows.size);

    if (results.length < rangeChunkSize) return [...rows.values()];
    const lastSeq = seqOf(results[results.length - 1]);
    // The next chunk reads from the last row again: a row sharing its seq, as two unstamped rows can, comes with it
    if (lastSeq === undefined || lastSeq - 1 <= afterSeq) throw new Error(`A full range chunk of ${entityType} moved the read no further`);
    afterSeq = lastSeq - 1;
  }
}

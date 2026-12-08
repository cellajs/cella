import type { ProductEntityType } from 'shared';
import { isUnpublishedDraft } from 'shared/published-rows';
import { asRecord } from 'shared/utils/as-record';
import { getEntityRangeFetch, rangeChunkSize, rowOutsideRange, type SeqRange, seqOf } from '~/query/lists/entity-query-registry';
import { readRequest } from '~/query/lists/read-whole-list';
import type { RowBase } from '~/query/lists/types';
import type { QueryOrgContext } from '~/query/types';

type RowScope = QueryOrgContext & {
  /** Narrows the read to this channel's subtree; none reads the whole organization. */
  channelId?: string;
};

interface ReadAllRowsOptions {
  signal?: AbortSignal;
  /** Called after each chunk with the number of live rows read so far. */
  onProgress?: (rows: number) => void;
}

/** Chunks one range read takes at most: writes that keep coming can keep its end ahead of it. */
const maxChunks = 1000;

// Past every position the scope will have: the read ends at its first chunk that is not full
const endOfRange = Number.MAX_SAFE_INTEGER;

/** Before every row: the rows CDC has not stamped hold seq 0, and no id sorts before the nil uuid. */
const beforeEveryRow = { afterSeq: 0, afterId: '00000000-0000-0000-0000-000000000000' } satisfies Omit<SeqRange, 'untilSeq'>;

/** A deleted row, or a draft: an export holds what others read too. */
export const isGone = (row: RowBase) => {
  const { deletedAt } = asRecord(row);
  return (typeof deletedAt === 'string' && deletedAt.length > 0) || isUnpublishedDraft(asRecord(row));
};

/**
 * Every live row of `entityType` the caller reads in `scope`, without touching the query cache: one range read in
 * (seq, id) order from before every row, the unstamped ones first, each chunk continuing after the last row of the last.
 */
export async function readAllRows(
  entityType: ProductEntityType,
  scope: RowScope,
  { signal, onProgress }: ReadAllRowsOptions = {},
): Promise<RowBase[]> {
  const rangeFetch = getEntityRangeFetch(entityType);
  if (!rangeFetch) throw new Error(`${entityType} registers no range read`);

  const rows = new Map<string, RowBase>();
  let position: Omit<SeqRange, 'untilSeq'> = beforeEveryRow;
  for (let chunks = 0; ; chunks++) {
    if (chunks >= maxChunks) throw new Error(`${entityType} kept changing: its read found no end in ${maxChunks} chunks of ${rangeChunkSize} rows`);
    const query = { ...position, untilSeq: endOfRange, maxPageSize: rangeChunkSize };
    const { results } = await readRequest(() => rangeFetch({ ...scope, query }), signal);
    if (rowOutsideRange(results, query)) throw new Error(`A range read of ${entityType} answered rows outside its range`);

    // A row changed during the read moves past its position and comes again: the last read wins, a deletion or draft drops it
    for (const row of results) {
      if (isGone(row)) rows.delete(row.id);
      else rows.set(row.id, row);
    }
    onProgress?.(rows.size);

    if (results.length < rangeChunkSize) return [...rows.values()];
    const last = results[results.length - 1];
    const afterSeq = seqOf(last);
    if (afterSeq === undefined) throw new Error(`A full range chunk of ${entityType} carried no positions`);
    position = { afterSeq, afterId: last.id };
  }
}

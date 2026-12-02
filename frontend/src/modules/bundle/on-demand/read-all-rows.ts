import type { ProductEntityType } from 'shared';
import { isUnpublishedDraft } from 'shared/published-rows';
import { asRecord } from 'shared/utils/as-record';
import { getEntityListFetch, getEntityRangeFetch, rowOutsideRange, seqOf, syncChunkSize } from '~/query/basic/entity-query-registry';
import { readRequest, readWholeList } from '~/query/basic/read-whole-list';
import type { ItemData } from '~/query/basic/types';
import type { QueryOrgContext } from '~/query/types';

type RowScope = QueryOrgContext & {
  /** Narrows the read to this channel's subtree; none reads the whole organization. */
  channelId?: string;
};

interface ReadAllRowsOptions {
  signal?: AbortSignal;
  /** Called after each chunk and each list page with the number of live rows read so far. */
  onProgress?: (rows: number) => void;
}

/** Chunks one range read takes at most: writes that keep coming can keep its end ahead of it. */
const maxChunks = 1000;

// Past every position the scope will have: the read ends at its first chunk that is not full
const endOfRange = Number.MAX_SAFE_INTEGER;

/** A deleted row, or a draft: an export holds what others read too. */
export const isGone = (row: ItemData) => {
  const { deletedAt } = asRecord(row);
  return (typeof deletedAt === 'string' && deletedAt.length > 0) || isUnpublishedDraft(asRecord(row));
};

/**
 * Every live row of `entityType` the caller reads in `scope`, without touching the query cache: a range read in `seq`
 * order, which misses a row CDC has not stamped (`seq` 0), then the whole list (`readWholeList`) when fewer of its rows
 * are live than the list's exact total. A deletion CDC has not stamped by then still counts as live and can hide such a row.
 * @throws IncompleteReadError or ShiftedReadError from the list's read.
 */
export async function readAllRows(
  entityType: ProductEntityType,
  scope: RowScope,
  { signal, onProgress }: ReadAllRowsOptions = {},
): Promise<ItemData[]> {
  const rangeFetch = getEntityRangeFetch(entityType);
  const listFetch = getEntityListFetch(entityType);
  if (!rangeFetch || !listFetch) throw new Error(`${entityType} registers no range read or no list read`);

  const rows = new Map<string, ItemData>();
  /** Reads the range after `from` until a chunk is not full, and returns the newest position it saw. */
  const readRange = async (from: number) => {
    let afterSeq = from;
    for (let chunks = 0; ; chunks++) {
      if (chunks >= maxChunks) throw new Error(`${entityType} kept changing: its read found no end in ${maxChunks} chunks of ${syncChunkSize} rows`);
      const query = { afterSeq, untilSeq: endOfRange, maxPageSize: syncChunkSize };
      const { results } = await readRequest(() => rangeFetch({ ...scope, query }), signal);
      if (rowOutsideRange(results, query)) throw new Error(`A range read of ${entityType} answered rows outside its range`);

      // A row changed during the read moves past its position and comes again: the last read wins, a deletion or draft drops it
      for (const row of results) {
        if (isGone(row)) rows.delete(row.id);
        else rows.set(row.id, row);
      }
      onProgress?.(rows.size);

      const newest = Math.max(afterSeq, ...results.map((row) => seqOf(row) ?? afterSeq));
      if (results.length < syncChunkSize) return newest;
      if (newest <= afterSeq) throw new Error(`A full range chunk of ${entityType} carried no positions`);
      afterSeq = newest;
    }
  };

  const end = await readRange(0);
  const { totalSize } = await readRequest(() => listFetch({ ...scope, query: { maxPageSize: 1 } }), signal);
  // Only rows of the first read count against the total: reading on drops rows deleted before it and adds rows created after
  const firstRead = [...rows.keys()];
  await readRange(end);
  if (firstRead.filter((id) => rows.has(id)).length >= totalSize) return [...rows.values()];

  // The list's own drafts count toward its total but are no export rows: they are counted, not kept
  const added = await readWholeList((query) => listFetch({ ...scope, query }), {
    list: entityType,
    signal,
    keep: (row) => !isGone(row) && !rows.has(row.id),
    onProgress: (kept) => onProgress?.(rows.size + kept),
  });
  for (const row of added) rows.set(row.id, row);
  return [...rows.values()];
}

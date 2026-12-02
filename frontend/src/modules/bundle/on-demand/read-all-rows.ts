import type { ProductEntityType } from 'shared';
import { isUnpublishedDraft } from 'shared/published-rows';
import { asRecord } from 'shared/utils/as-record';
import { getEntityListFetch, getEntityRangeFetch, rowOutsideRange, seqOf, syncChunkSize } from '~/query/basic/entity-query-registry';
import { readRequest, readWholeList } from '~/query/basic/read-whole-list';
import type { ItemData } from '~/query/basic/types';

export interface RowScope {
  tenantId: string;
  organizationId: string;
  /** Narrows the read to this channel's subtree; none reads the whole organization. */
  channelId?: string;
}

export interface ReadAllRowsOptions {
  signal?: AbortSignal;
  /** Called after each chunk and each list page with the number of live rows read so far. */
  onProgress?: (rows: number) => void;
}

/** Chunks one range read takes at most: writes that keep coming can keep its end ahead of it. */
const maxChunks = 1000;

// Past every position the scope will have: the read ends at its first chunk that is not full
const endOfRange = Number.MAX_SAFE_INTEGER;

/** A deleted row, or a draft: an export holds what others read too. */
const isGone = (row: ItemData) => {
  const { deletedAt } = asRecord(row);
  return (typeof deletedAt === 'string' && deletedAt.length > 0) || isUnpublishedDraft(asRecord(row));
};

/**
 * Every live row of `entityType` the caller reads in `scope`, without touching the query cache. The range read in `seq`
 * order is the main read: a row edited meanwhile comes again at its new position. A row CDC has not stamped holds `seq`
 * 0, which no range reaches: after the list's total (which must be an exact count, `ListFetch`), the range is read on
 * from where it ended, and when fewer rows of the first range read are still live than the list counts, the list is
 * read whole (`readWholeList`) and the rows it adds are merged in. A row deleted after the range read passed it and
 * before the total, whose deletion CDC has not stamped when the range is read on, still counts as live and can hide an
 * unstamped row.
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
  // The total counts the rows live when it was read. Reading on drops a row deleted before then, and adds rows that may
  // be created after: only rows of the first read count against the total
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

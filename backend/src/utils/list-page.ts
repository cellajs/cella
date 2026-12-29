// review:unreviewed

import { createHash } from 'node:crypto';
import { z } from '@hono/zod-openapi';
import { isRecord } from 'shared/utils/as-record';
import { parseJson } from 'shared/utils/parse-json';
import { AppError } from '#/core/app-error';
import { requireReadableRows } from '#/core/list-read-check';
import { checksAuthoringRules } from '#/core/openapi-validation';
import type { ListTotal, SliceRows } from '#/db/utils/list-total';
import type { pageQuerySchema } from '#/schemas/common-schemas';
import { decryptData, encryptData } from '#/utils/data-encryption';
import { type SeqRange, seqRangeOf } from '#/utils/seq-range';

/** Where a page starts in its list, and how many rows to read from there. */
export interface PageSlice {
  offset: number;
  limit: number;
}

/** The paging params as `pageQuerySchema` parses them, and the range bounds of a product list. */
type PageQuery = z.infer<typeof pageQuerySchema> &
  Partial<SeqRange> & {
    /** The fields each row carries; changing them keeps a token valid: the rows and their order stay the same. */
    include?: readonly string[];
  };

/** Rows before a token's position a page rereads, to find the previous page's last rows after earlier rows left. */
const anchorReach = 10;

/** The last rows of a page whose ids its token keeps. */
const anchorCount = 2;

/** What a page token seals: the offset of the next page, and the ids of the last rows of the page that issued it. */
const pagePositionSchema = z.object({ offset: z.int().min(0), anchors: z.array(z.string()).max(anchorCount) });

type PagePosition = z.infer<typeof pagePositionSchema>;

const idOf = (row: unknown) => (isRecord(row) && typeof row.id === 'string' ? row.id : undefined);

/** `value` with object keys sorted and undefined members left out, so equal params serialize alike. */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, member]) => member !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, member]) => [key, canonical(member)]),
  );
};

/** A token decrypts only for the path and params that issued it; `maxPageSize` and `skip` may change per page. */
const tokenPurpose = (path: string, params: object) =>
  `page-token:${createHash('sha256')
    .update(path)
    .update('\n')
    .update(JSON.stringify(canonical(params)))
    .digest('base64url')}`;

/** A client can neither read nor forge a page token (AEP-158), and its format is the server's to change. */
const sealPageToken = (position: PagePosition, purpose: string) => encryptData(JSON.stringify(position), purpose);

/** @throws AppError 400 `invalid_page_token` for a token altered or issued for another list or other params. */
const openPageToken = (token: string, purpose: string): PagePosition => {
  try {
    return pagePositionSchema.parse(parseJson(decryptData(token, purpose)));
  } catch {
    throw new AppError(400, 'invalid_page_token', 'warn');
  }
};

/** A total as a page reports it: `totalCapped` marks a count that stopped. */
const totalFields = (total: ListTotal) =>
  typeof total === 'number' ? { totalSize: total } : { totalSize: total.atLeast, totalCapped: true as const };

/** Rejects a range fetch whose list operation ignored the range: the client's cursor would move past deletions it never received. */
const requireRowsInRange = (items: unknown[], { afterSeq, untilSeq }: SeqRange): void => {
  const outside = items.some((row) => isRecord(row) && typeof row.seq === 'number' && (row.seq <= afterSeq || row.seq > untilSeq));
  if (!outside) return;
  const message = 'A range fetch returned rows outside its range: filter the list with seqRangeFetch (backend/src/utils/seq-range).';
  throw new AppError(500, 'server_error', 'error', { message });
};

/**
 * One page of a list (AEP-158); a range fetch (`afterSeq`, `untilSeq`) is a sync chunk and returns no token.
 * Read by token without a skip, a page sets `positionLost` unless the previous page's last rows sit together in order:
 * existing rows may have been skipped.
 * @param ctx the request, whose path a token is bound to
 * @throws AppError 400 `invalid_page_token`
 * @throws AppError 500 in development and tests for entity rows read through no readable-rows filter (`requireReadableRows`), or outside the range
 */
export async function readListPage<T, E extends object = object>(
  ctx: { req: { path: string } },
  query: PageQuery,
  read: (slice: PageSlice) => Promise<SliceRows<T> & E>,
) {
  const { pageToken, maxPageSize, skip, include: _include, ...params } = query;

  const range = seqRangeOf(query);
  if (range) {
    const { items, total, ...rest } = await read({ offset: 0, limit: maxPageSize });
    if (checksAuthoringRules) {
      requireReadableRows(items);
      requireRowsInRange(items, range);
    }
    return { ...rest, results: items, ...totalFields(total) };
  }

  const purpose = tokenPurpose(ctx.req.path, params);
  const position = pageToken ? openPageToken(pageToken, purpose) : { offset: 0, anchors: [] };
  const reach = skip || !position.anchors.length ? 0 : Math.min(anchorReach, position.offset);
  const start = position.offset + skip - reach;
  const { items, total, ...rest } = await read({ offset: start, limit: reach + maxPageSize + 1 });
  if (checksAuthoringRules) requireReadableRows(items);

  const isAnchor = (row: unknown) => {
    const id = idOf(row);
    return id !== undefined && position.anchors.includes(id);
  };
  const lookBack = items.slice(0, reach);
  const anchorIndex = lookBack.findLastIndex(isAnchor);
  const from = anchorIndex >= 0 ? anchorIndex + 1 : reach;
  const firstAnchor = anchorIndex - position.anchors.length + 1;
  const placed = anchorIndex >= 0 && position.anchors.every((id, index) => idOf(lookBack[firstAnchor + index]) === id);
  const positionLost = reach > 0 && !placed;
  const page = items.slice(from, from + maxPageSize + 1);
  const results = page.slice(0, maxPageSize);
  const anchors = results.slice(-anchorCount).flatMap((row) => idOf(row) ?? []);
  const next = { offset: start + from + results.length, anchors };
  return {
    ...rest,
    results,
    nextPageToken: page.length > maxPageSize ? sealPageToken(next, purpose) : undefined,
    ...totalFields(total),
    ...(positionLost && { positionLost: true as const }),
  };
}

/** A slice of a list held in memory, for a list too small to page through in the database. */
export const sliceOf = <T>(rows: T[], { offset, limit }: PageSlice): SliceRows<T> => ({
  items: rows.slice(offset, offset + limit),
  total: rows.length,
});

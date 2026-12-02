import { z } from '@hono/zod-openapi';
import type { ProductEntityType } from 'shared';
import { tombstoneKeys } from '#/utils/seq-range';

/** The `totalSize` of a list page; a list whose count is no exact count describes its own. */
const totalSizeSchema = z.int().min(0).describe('Results across all pages, after filters: an exact count.');

/**
 * A page of a list (AEP-132, AEP-158): its `results`, a `nextPageToken` while more results follow, the `totalSize`
 * across all pages, and `positionLost` on a page that cannot show it starts where the page before it ended.
 */
export const paginationSchema = <O, I>(schema: z.ZodType<O, I>, totalSize = totalSizeSchema) =>
  z.object({
    results: z.array(schema),
    nextPageToken: z.string().optional().describe('Pass as `pageToken` to read the next page. Absent on the last page.'),
    totalSize,
    positionLost: z
      .literal(true)
      .optional()
      .describe(
        "Present on a page read by `pageToken` that did not find the previous page's last rows just before its offset, next to each other and in their order: rows left, entered or moved meanwhile, and live rows may have moved past the page. A read that must hold every row reads the list again. Absent on every other page.",
      ),
  });

/** A page of a product list, whose range reads return soft-deleted rows as tombstones (`projectTombstones`). */
export const productListResponseSchema = <T extends z.ZodObject>(entityType: ProductEntityType, schema: T) => {
  const kept = new Set(tombstoneKeys(entityType));
  const tombstone = z
    .object({ ...Object.fromEntries(Object.entries(schema.shape).filter(([key]) => kept.has(key))), deletedAt: z.string() })
    .describe('A soft-deleted row: the fields that place it, without its content.');
  const totalSize = totalSizeSchema.describe(
    "Results across all pages, after filters. Exact, except an organization-wide read without a search or `exactTotal` on a list that has a counter, which counts from the organization's counter and can trail a write by moments. A range read counts its own results.",
  );
  return paginationSchema(z.union([schema, tombstone]), totalSize);
};

/** Passing an item schema produces `results: T[]`, as a list page names its rows; omitting it requires an empty array. */
export const batchResponseSchema = <T extends z.ZodType>(itemSchema?: T) =>
  z.object({
    results: itemSchema ? z.array(itemSchema) : z.array(z.unknown()).max(0),
    rejectedIds: z.array(z.string()).describe('Identifiers of items that could not be processed'),
    rejectionReasons: z.record(z.string(), z.array(z.string())).optional().describe('Map of reason code to rejected item IDs'),
  });

/** The result of a batch operation that returns no rows: the rejected ids, optionally by reason. */
export type BatchResponseEmpty = z.infer<ReturnType<typeof batchResponseSchema<z.ZodNever>>>;

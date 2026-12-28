// review:unreviewed

import { z } from '@hono/zod-openapi';
import type { ProductEntityType } from 'shared';
import { schemaTags } from '#/core/schema-tags';
import { mockBatchRejectionsResponse } from '#/mocks/mock-batch-response';
import { tombstoneKeys } from '#/utils/seq-range';

/** A list whose count differs passes a `totalSize` with its own description. */
const totalSizeSchema = z
  .int()
  .min(0)
  .describe(
    'Count of matching results across all pages after applying filters. Exact unless `totalCapped` is set: the count stops at 10,000 and the list holds this many results or more.',
  );

/** A page of a list (AEP-132, AEP-158). */
export const listPageSchema = <O, I>(schema: z.ZodType<O, I>, totalSize = totalSizeSchema) =>
  z.object({
    results: z.array(schema),
    nextPageToken: z.string().optional().describe('Opaque token to pass as `pageToken` for the next page. Omitted on the last page.'),
    totalSize,
    totalCapped: z.literal(true).optional().describe('Set to `true` when the count stopped and `totalSize` is a lower bound; omitted otherwise.'),
    positionLost: z
      .literal(true)
      .optional()
      .describe(
        "Set to `true` on a `pageToken` fetch when the previous page's trailing rows were no longer adjacent and in order immediately before the offset because rows were added, removed, or reordered. Clients requiring a complete snapshot should restart from the first page; omitted otherwise.",
      ),
  });

/** A page of a product list, whose range fetches return soft-deleted rows as tombstones (`projectTombstones`). */
export const productListResponseSchema = <T extends z.ZodObject>(entityType: ProductEntityType, schema: T) => {
  const kept = new Set(tombstoneKeys(entityType));
  const tombstone = z
    .object({ ...Object.fromEntries(Object.entries(schema.shape).filter(([key]) => kept.has(key))), deletedAt: z.string() })
    .describe('Soft-deleted row containing only positioning and identity fields with `deletedAt`, without row content.');
  const totalSize = totalSizeSchema.describe(
    'Count of matching results across all pages after filters, exact unless `totalCapped` is set. For a range fetch, the number of rows in the returned slice.',
  );
  const page = listPageSchema(z.union([schema, tombstone]), totalSize);
  return page.extend({
    results: page.shape.results.describe('Rows in the current page. Range fetches also include soft-deleted rows in the tombstone shape.'),
  });
};

/** The result of a batch operation that returns no rows. */
export const batchRejectionsSchema = z
  .object({
    rejectedIds: z.array(z.string()).describe('IDs rejected by the batch operation.'),
    rejectionReasons: z.record(z.string(), z.array(z.string())).optional().describe('Map of rejection reason codes to rejected IDs.'),
  })
  .openapi('BatchRejections', {
    description:
      'IDs rejected by a batch operation, grouped by reason code when the operation gives reasons. Batch operations that return no rows respond with this object, and all others extend it with `results`.',
    example: mockBatchRejectionsResponse(),
    'x-tags': schemaTags('data', 'entities', 'cella'),
  });

export type BatchRejections = z.infer<typeof batchRejectionsSchema>;

/** The result of a batch operation that returns rows of `itemSchema`. */
export const batchResponseSchema = <T extends z.ZodType>(itemSchema: T) =>
  batchRejectionsSchema
    .extend({ results: z.array(itemSchema) })
    // `extend` copies the docs fields of `BatchRejections`, whose example has no `results`.
    .openapi({ description: 'Rows returned by the batch operation, with the IDs it rejected.', example: undefined, 'x-tags': undefined });

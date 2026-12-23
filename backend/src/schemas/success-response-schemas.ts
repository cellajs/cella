// review:unreviewed

import { z } from '@hono/zod-openapi';
import type { ProductEntityType } from 'shared';
import { tombstoneKeys } from '#/utils/seq-range';

/** A list whose count is not exact passes a `totalSize` with its own description. */
const totalSizeSchema = z.int().min(0).describe('Exact count of matching results across all pages after applying filters.');

/** A page of a list (AEP-132, AEP-158). */
export const listPageSchema = <O, I>(schema: z.ZodType<O, I>, totalSize = totalSizeSchema) =>
  z.object({
    results: z.array(schema),
    nextPageToken: z.string().optional().describe('Opaque token to pass as `pageToken` for the next page. Omitted on the last page.'),
    totalSize,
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
    'Total matching results across all pages after filters. Exact except for unfiltered organization-wide reads backed by an organization counter (which can briefly lag writes), and scoped to the returned slice for range fetches.',
  );
  const page = listPageSchema(z.union([schema, tombstone]), totalSize);
  return page.extend({
    results: page.shape.results.describe('Rows in the current page. Range fetches also include soft-deleted rows in the tombstone shape.'),
  });
};

/** `results` holds rows of `itemSchema`, and must be empty when no `itemSchema` is passed. */
export const batchResponseSchema = <T extends z.ZodType>(itemSchema?: T) =>
  z.object({
    results: itemSchema ? z.array(itemSchema) : z.array(z.unknown()).max(0),
    rejectedIds: z.array(z.string()).describe('IDs rejected by the batch operation.'),
    rejectionReasons: z.record(z.string(), z.array(z.string())).optional().describe('Map of rejection reason codes to rejected IDs.'),
  });

/**
 * The result of a batch operation that returns no rows, containing rejected IDs and optional rejection reasons.
 * @public
 */
export type BatchResponseEmpty = z.infer<ReturnType<typeof batchResponseSchema<z.ZodNever>>>;

// review:unreviewed

import { z } from '@hono/zod-openapi';
import type { ProductEntityType } from 'shared';
import { tombstoneKeys } from '#/utils/seq-range';

/** A list whose count is not exact passes a `totalSize` with its own description. */
const totalSizeSchema = z.int().min(0).describe('Results across all pages, after filters: an exact count.');

/** A page of a list (AEP-132, AEP-158). */
export const listPageSchema = <O, I>(schema: z.ZodType<O, I>, totalSize = totalSizeSchema) =>
  z.object({
    results: z.array(schema),
    nextPageToken: z.string().optional().describe('Pass as `pageToken` to read the next page. Absent on the last page.'),
    totalSize,
    positionLost: z
      .literal(true)
      .optional()
      .describe(
        "Present on a page fetched by `pageToken` that did not find the previous page's last rows just before its offset, next to each other and in their order: rows left, entered or moved meanwhile, and existing rows may have moved past the page. A client that must hold every row fetches the list again. Absent on every other page.",
      ),
  });

/** A page of a product list, whose range fetches return soft-deleted rows as tombstones (`projectTombstones`). */
export const productListResponseSchema = <T extends z.ZodObject>(entityType: ProductEntityType, schema: T) => {
  const kept = new Set(tombstoneKeys(entityType));
  const tombstone = z
    .object({ ...Object.fromEntries(Object.entries(schema.shape).filter(([key]) => kept.has(key))), deletedAt: z.string() })
    .describe('A soft-deleted row: the fields that place it, without its content.');
  const totalSize = totalSizeSchema.describe(
    "Results across all pages, after filters. Exact, except an organization-wide read without a search on a list that has a counter, which counts from the organization's counter and can trail a write by moments. A range fetch counts its own results.",
  );
  const page = listPageSchema(z.union([schema, tombstone]), totalSize);
  return page.extend({
    results: page.shape.results.describe('The rows of the page. A range fetch also returns soft-deleted rows, in the second shape.'),
  });
};

/** `results` holds rows of `itemSchema`, and must be empty when no `itemSchema` is passed. */
export const batchResponseSchema = <T extends z.ZodType>(itemSchema?: T) =>
  z.object({
    results: itemSchema ? z.array(itemSchema) : z.array(z.unknown()).max(0),
    refusedIds: z.array(z.string()).describe('Ids the batch refused'),
    refusalReasons: z.record(z.string(), z.array(z.string())).optional().describe('Map of reason code to refused ids'),
  });

/**
 * The result of a batch operation that returns no rows: the refused ids, optionally by reason.
 * @public
 */
export type BatchResponseEmpty = z.infer<ReturnType<typeof batchResponseSchema<z.ZodNever>>>;

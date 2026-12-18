// review:unreviewed

import { z } from '@hono/zod-openapi';
import { batchUpdateMax } from 'shared/sync/sync-pace';
import { registerFieldOperations } from '#/core/openapi-validation';
import { isArrayDelta } from '#/core/stx/array-delta';
import { translatedError, validUuidSchema } from '#/schemas/common-schemas';
import { type StxBase, stxBaseSchema } from '#/schemas/sync-transaction-schemas';

/** At least one op, and no HLC timestamp but a scalar op's. */
const checkOps = (val: { ops: Record<string, unknown>; stx: StxBase }, ctx: z.RefinementCtx) => {
  if (Object.keys(val.ops).length === 0) {
    ctx.addIssue({ code: 'custom', message: 'At least one op must be provided', path: ['ops'] });
  }

  for (const field of Object.keys(val.stx.fieldTimestamps)) {
    if (!Object.hasOwn(val.ops, field) || isArrayDelta(val.ops[field])) {
      ctx.addIssue({ code: 'custom', message: `Timestamp "${field}" does not match a scalar op`, path: ['stx', 'fieldTimestamps', field] });
    }
  }
};

/** Update schema for `{ ops, stx }`: an op is an AWSet delta (`{ add, remove }`) or an LWW scalar, ordered by its HLC timestamp. */
export function createUpdateSchema<T extends z.ZodRawShape>(opsShape: T) {
  const partialOps = z.object(opsShape).partial();
  return registerFieldOperations(z.object({ ops: partialOps, stx: stxBaseSchema }).superRefine(checkOps));
}

/** One row of a batch update: the single update's `{ ops, stx }` with the row's id. */
export function createUpdateItemSchema<T extends z.ZodRawShape>(opsShape: T) {
  const partialOps = z.object(opsShape).partial();
  return z.object({ id: validUuidSchema, ops: partialOps, stx: stxBaseSchema }).superRefine(checkOps);
}

/** The terms every batch update route answers by, appended to its own first sentence in the route's `description`. */
export const batchUpdateTerms =
  'A row the caller may not update is listed in `refusedIds`, and a row whose ops change nothing is answered as stored. Takes no `If-Match`: send a conditional update to the single route.';

/** A product's batch update body: its update items, each of a different row. */
export const batchUpdateBodySchema = <T extends z.ZodType<{ id: string }>>(item: T) =>
  item
    .array()
    .min(1)
    .max(batchUpdateMax)
    .refine(
      (items) => new Set(items.map(({ id }) => id.toLowerCase())).size === items.length,
      translatedError('error:invalid_duplicate_items', { name: 'ID' }),
    );

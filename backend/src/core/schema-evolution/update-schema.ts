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
  const partialOps = z.object(opsShape).partial().describe('Fields to update; provide at least one field.');
  return registerFieldOperations(z.object({ ops: partialOps, stx: stxBaseSchema }).superRefine(checkOps));
}

/** Shared batch-update response semantics appended to each route's `description`. */
export const batchUpdateTerms = 'Rows the caller may not update are listed in `rejectedIds`. A row whose ops change nothing is returned as stored.';

/** A product's batch update body: its rows, each the single update's `{ ops, stx }` with the id of a different row. */
export const createBatchUpdateBodySchema = <T extends z.ZodRawShape>(opsShape: T) =>
  z
    .object({
      id: validUuidSchema.describe('ID of the item to update.'),
      ops: z.object(opsShape).partial().describe('Fields to update; provide at least one field.'),
      stx: stxBaseSchema,
    })
    .superRefine(checkOps)
    .array()
    .min(1)
    .max(batchUpdateMax)
    .refine(
      (items) => new Set(items.map(({ id }) => id.toLowerCase())).size === items.length,
      translatedError('error:invalid_duplicate_items', { name: 'ID' }),
    )
    .describe(`Items to update in one transaction (up to ${batchUpdateMax} unique IDs).`);

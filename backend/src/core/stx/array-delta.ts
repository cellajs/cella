import { z } from '@hono/zod-openapi';
import { arrayDeltaMaxItems } from 'shared/sync/fold-updates';

export { type ArrayDelta, applyArrayDelta, isArrayDelta } from 'shared/sync/array-delta';

/** Bounded AWSet delta schema for set-type update ops such as labels and assignedTo. */
export const arrayDeltaSchema = <T extends z.ZodType<string>>(itemSchema: T, maxItems = arrayDeltaMaxItems) => {
  const itemsSchema = z
    .array(itemSchema)
    .max(maxItems)
    .refine((items) => new Set(items).size === items.length, 'Delta items must be unique');

  return z.object({ add: itemsSchema.default([]), remove: itemsSchema.default([]) }).superRefine(({ add, remove }, ctx) => {
    const removed = new Set(remove);
    if (add.some((item) => removed.has(item))) {
      ctx.addIssue({ code: 'custom', message: 'The same item cannot be added and removed' });
    }
  });
};

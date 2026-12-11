// review status:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig, seenBatchMax } from 'shared';
import { validIdSchema } from '#/schemas';

/** A batch of product ids the user has seen. */
export const seenBatchBodySchema = z.object({
  productIds: validIdSchema.array().min(1).max(seenBatchMax).describe('Product IDs the user has viewed since last batch'),
  productType: z.enum(appConfig.seenTrackedProductTypes).describe('Product type for all IDs in this batch'),
});

export const seenBatchResponseSchema = z.object({ newCount: z.number().int().min(0).describe('Number of entities newly marked as seen (deduped)') });

/** Unseen counts keyed by channel id, then by product type. */
export const unseenCountsResponseSchema = z.record(z.string(), z.record(z.string(), z.number().int().min(0)));

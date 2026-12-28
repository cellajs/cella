// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { seenBatchMax } from 'shared/api-constants';
import { validIdSchema } from '#/schemas';

/** A batch of product ids the user has seen. */
export const seenBatchBodySchema = z.object({
  productIds: validIdSchema.array().min(1).max(seenBatchMax).describe('Product entity IDs viewed since the last batch.'),
  productType: z.enum(appConfig.seenTrackedProductTypes).describe('Product entity type shared by all IDs in this batch.'),
});

export const seenBatchResponseSchema = z.object({
  newCount: z.number().int().min(0).describe('Number of entities newly marked as seen (deduplicated).'),
});

/** Unseen counts keyed by channel id, then by product type. */
export const unseenCountsResponseSchema = z.record(z.string(), z.record(z.string(), z.number().int().min(0)));

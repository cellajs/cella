// review:unreviewed

import { z } from '@hono/zod-openapi';
import type { ProductEntityType } from 'shared';
import { linkCodeLength } from 'shared/short-link';
import { stxIdsSchema } from '#/schemas/sync-transaction-schemas';

const shareEndsAtSchema = z.union([
  z
    .string()
    .max(64)
    .pipe(z.iso.datetime({ offset: true }))
    .refine((value) => Date.parse(value) > Date.now(), 'The end of a share lies ahead')
    .openapi({ format: 'date-time' }),
  z.null(),
]);

export const shareBodySchema = z.object({
  shareEndsAt: shareEndsAtSchema.optional().openapi({
    description:
      'Timestamp when the share link expires, or null for no expiration. If omitted, new shares do not expire and existing shares keep their current expiration.',
  }),
  stx: stxIdsSchema.optional(),
});

export const unshareBodySchema = z.object({ stx: stxIdsSchema.optional() });

/** The response of `~share`: the link, and the row as the write left it. */
export const shareResponseSchema = (entityType: ProductEntityType, entitySchema: z.ZodType) =>
  z.object({
    link: z.string().openapi({ description: 'Short link granting public access to the item until the share expires.' }),
    [entityType]: entitySchema,
  });

/** The `shared` filter of a shareable product's list. */
export const sharedQuerySchema = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === 'true'))
  .openapi({
    description: 'Filter to items whose share link opens now (`true`) or items it does not open, unshared or ended (`false`); omit to return both.',
  });

/** The link code a visitor presents. */
export const linkCodeBodySchema = z.object({
  linkCode: z.string().max(linkCodeLength).openapi({ description: 'Short-link code extracted from the shared page URL fragment.' }),
});

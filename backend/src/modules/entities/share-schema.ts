import { z } from '@hono/zod-openapi';
import type { ProductEntityType } from 'shared';
import { shareCodeLength } from 'shared/share-link';
import { stxIdsSchema } from '#/schemas/sync-transaction-schemas';

/** A share's end: an instant still ahead, or null for a share without an end. */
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
    description: 'When the link stops opening the row; null for no end. Left out, a new share has no end and a share keeps its own.',
  }),
  stx: stxIdsSchema.optional(),
});

export const unshareBodySchema = z.object({ stx: stxIdsSchema.optional() });

/** The answer of `~share`: the link, and the row as the write left it under the name of its type. */
export const shareAnswerSchema = (entityType: ProductEntityType, entitySchema: z.ZodType) =>
  z.object({
    link: z
      .string()
      .openapi({ description: 'The link that opens the row to whoever holds it, the same on each share of the row until the share ends.' }),
    [entityType]: entitySchema,
  });

/** The `shared` filter of a shareable product's list: `true` reads its shared rows, `false` the others. */
export const sharedQuerySchema = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === 'true'))
  .openapi({ description: 'Only the rows a share link opens (true) or only the others (false); both when left out.' });

/** What a visitor presents: the share code, read from the fragment of the share's page. */
export const shareCodeBodySchema = z.object({
  shareCode: z.string().max(shareCodeLength).openapi({ description: 'The code of the share link, from the fragment of the page it opens.' }),
});

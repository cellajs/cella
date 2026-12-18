// review:unreviewed

import { z } from '@hono/zod-openapi';
import { stxSchema } from 'shared/sync/stx';
import { batchDeleteMax } from 'shared/sync/sync-pace';
import { schemaTags } from '#/core/openapi-helpers';
import { hlcMaxLength, isValidHLC } from '#/core/stx/hlc';
import { boundedRecord, idsBodySchema } from '#/schemas/common-schemas';
import { mockStxBase } from '#/schemas/sync-transaction-mocks';

/** Used for both storage and request validation. */
export const stxBaseSchema = stxSchema
  .extend({
    // More keys than any product has scalar fields.
    fieldTimestamps: boundedRecord(z.string().max(hlcMaxLength).refine(isValidHLC, 'Invalid HLC timestamp'), 100).describe(
      'When each changed scalar field was edited, as an HLC timestamp: a later edit of the field wins. A field left out counts as edited on arrival.',
    ),
  })
  .openapi('StxBase', {
    description:
      'The sync envelope on every product write: a mutation ID, a source ID and per-field timestamps. Clients send it with each create and update; the server merges concurrent edits by its timestamps, and a client recognizes its own writes coming back by the source ID.',
    example: mockStxBase(),
    'x-tags': schemaTags('embedded', 'cella'),
  });

export const nullableStxBaseSchema = z.union([stxBaseSchema, z.null()]);

export type StxBase = z.infer<typeof stxBaseSchema>;

/** The stx fields by which a client tells its own echo. */
export const stxIdsSchema = stxBaseSchema.pick({ mutationId: true, sourceId: true });

/** The optional `stx` prevents echoing the change back to its source. */
export const idsWithStxBodySchema = (maxItems = batchDeleteMax) => idsBodySchema(maxItems).extend({ stx: stxIdsSchema.optional() });

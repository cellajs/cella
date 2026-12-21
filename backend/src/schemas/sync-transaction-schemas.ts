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
      'Per-field HLC timestamps recording when each changed scalar field was edited; newer timestamps win during merge. Omitted fields default to the arrival timestamp.',
    ),
  })
  .openapi('StxBase', {
    description:
      'Sync transaction envelope sent on product creates and updates, containing a mutation ID, source ID, and per-field HLC timestamps. The server uses field timestamps to merge concurrent edits, and clients use `sourceId` to recognize echoes of their own writes.',
    example: mockStxBase(),
    'x-tags': schemaTags('embedded', 'cella'),
  });

export const nullableStxBaseSchema = z.union([stxBaseSchema, z.null()]);

export type StxBase = z.infer<typeof stxBaseSchema>;

/** Subset of `stx` fields (`mutationId` and `sourceId`) used by clients to identify echoes of their own writes. */
export const stxIdsSchema = stxBaseSchema.pick({ mutationId: true, sourceId: true });

/** The optional `stx` prevents echoing the change back to its source. */
export const idsWithStxBodySchema = (maxItems = batchDeleteMax) =>
  idsBodySchema(maxItems)
    .extend({ stx: stxIdsSchema.optional() })
    .openapi({
      example: {
        ids: ['0193f5a2-7c4e-7b1d-9a3f-5e8c2d1b4a60'],
        stx: { mutationId: '0193f5a2-7c4f-7e2a-8b5c-6f9d3e2c5b71', sourceId: '0193f5a2-6d10-7f3b-a46d-7a0e4f3d6c82' },
      },
    });

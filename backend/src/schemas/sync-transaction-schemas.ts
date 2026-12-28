// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/schema-tags';
import { boundedRecord } from '#/schemas/common-schemas';
import { mockStxBase } from '#/schemas/sync-transaction-mocks';

/** The `stx` of a stored row and of an update request. */
export const stxBaseSchema = z
  .object({
    // More keys than any product has scalar fields.
    fieldTimestamps: boundedRecord(z.number().int().nonnegative(), 100).describe(
      'Edit time of each changed scalar field, in epoch milliseconds. The later time wins during merge. A field without a time counts as edited on arrival, and so does one whose time lies ahead of the server clock.',
    ),
  })
  .openapi('StxBase', {
    description:
      'Edit times of the scalar fields of a product row. Product updates send them for the fields they change, and the server merges concurrent edits by them.',
    example: mockStxBase(),
    'x-tags': schemaTags('embedded', 'cella'),
  });

export type StxBase = z.infer<typeof stxBaseSchema>;

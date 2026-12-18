// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { nullableActorRefSchema } from '#/schemas/actor-ref';
import { channelEntityTypeSchema } from '#/schemas/common-schemas';
import { mockChannelBase } from '#/schemas/entity-base-mocks';

const entityCoreShape = { id: z.string(), name: z.string(), createdAt: z.string(), updatedAt: z.string().nullable() };

/** A row's writers on the wire: a full schema spreads this after its select shape to replace the id columns. */
export const auditShape = { createdBy: nullableActorRefSchema, updatedBy: nullableActorRefSchema };

/** The tombstone's actor, for product schemas: `deletedAt` stays the select shape's string. */
export const tombstoneShape = { deletedBy: nullableActorRefSchema };

/** Leaves out `included`, which channel response schemas add, to avoid a circular import. */
export const channelBaseSchema = z
  .object({
    ...entityCoreShape,
    tenantId: z.string(),
    entityType: channelEntityTypeSchema,
    slug: z.string(),
    thumbnailUrl: z.string().nullable(),
    bannerUrl: z.string().nullable(),
    archived: z
      .boolean()
      .openapi({ description: 'Closed to writes: it stays readable and keeps streaming, and only an unarchive or a delete changes it.' }),
    expiresAt: z.string().nullable().openapi({
      description:
        'When an archived channel below the organization is removed with all it holds; null while it is open. An unarchive before then keeps it.',
    }),
  })
  .openapi('ChannelBase', {
    description:
      'The fields every channel entity shares, such as organization; a channel owns memberships and roles. Used where a response names a channel without its details, such as the channel an invitation is for.',
    example: mockChannelBase(),
    'x-tags': schemaTags('embedded', 'entities', 'cella'),
  });

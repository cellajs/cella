// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { nullableActorRefSchema } from '#/schemas/actor-ref';
import { channelEntityTypeSchema } from '#/schemas/common-schemas';
import { mockChannelBase } from '#/schemas/entity-base-mocks';

const entityCoreShape = { id: z.string(), name: z.string(), createdAt: z.string(), updatedAt: z.string().nullable() };

/** Audit actor fields (`createdBy`, `updatedBy`) spread after a select shape to replace raw actor ID columns on the wire. */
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
    archived: z.boolean().openapi({
      description:
        'Whether the channel is archived and closed to writes. Archived channels remain readable and continue streaming, and can only be unarchived or deleted.',
    }),
    expiresAt: z.string().nullable().openapi({
      description:
        'Timestamp when an archived channel below the organization and its contents are scheduled for deletion, or `null` while active. Unarchiving before this time cancels deletion.',
    }),
  })
  .openapi('ChannelBase', {
    description:
      'Common fields shared by all channel entities (such as organizations), which own memberships and roles. Used when a response references a channel without its full details, such as on an invitation.',
    example: mockChannelBase(),
    'x-tags': schemaTags('embedded', 'entities', 'cella'),
  });

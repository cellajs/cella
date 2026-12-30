// review:unreviewed

import { z } from '@hono/zod-openapi';
import type { ChannelEntityType } from 'shared';
import { schemaTags } from '#/core/schema-tags';
import { nullableActorRefSchema } from '#/schemas/actor-ref';
import { channelEntityTypeSchema, validCDNUrlSchema, validNameSchema, validSlugSchema } from '#/schemas/common-schemas';
import { mockChannelBase } from '#/schemas/entity-base-mocks';
import { mergePatchSchema } from '#/schemas/merge-patch-schema';
import { channelToolsConfigSchema } from '#/schemas/tools-config';

/** Audit actor fields (`createdBy`, `updatedBy`) spread after a select shape to replace raw actor ID columns on the wire. */
export const auditShape = { createdBy: nullableActorRefSchema, updatedBy: nullableActorRefSchema };

/** The tombstone's actor, for product schemas: `deletedAt` stays the select shape's string. */
export const tombstoneShape = { deletedBy: nullableActorRefSchema };

/** The fields of `channelColumns` a person edits, spread in an update body before its `.partial()`; `toolsConfig` is a merge patch. */
export const channelEditShape = (entityType: ChannelEntityType) => ({
  slug: validSlugSchema,
  name: validNameSchema,
  thumbnailUrl: validCDNUrlSchema.nullable(),
  bannerUrl: validCDNUrlSchema.nullable(),
  toolsConfig: mergePatchSchema(channelToolsConfigSchema(entityType)),
});

/** Leaves out `included`, which channel response schemas add, to avoid a circular import. */
export const channelBaseSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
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

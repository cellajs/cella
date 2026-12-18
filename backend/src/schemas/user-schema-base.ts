// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { channelBaseSchema } from '#/schemas/entity-base';
import { mockUserBase } from '#/schemas/entity-base-mocks';

export const userBaseSchema = channelBaseSchema
  .omit({ entityType: true, tenantId: true, archived: true, expiresAt: true })
  .extend({
    description: z.string().nullable(),
    email: z.email().nullable().openapi({
      description: 'The proven email address, shown to every user whose roles let them see this one; null for an anonymous account.',
    }),
    entityType: z.literal('user'),
  })
  .openapi('UserBase', {
    description:
      'The user fields shown to every user whose roles let them see this one: name, slug, profile images, description and email address. User lookups and member lists return it with the last-seen time added; member lists add the membership too.',
    example: mockUserBase(),
    'x-tags': schemaTags('embedded', 'users', 'cella'),
  });

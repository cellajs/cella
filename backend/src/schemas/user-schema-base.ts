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
      description: 'Verified email address visible to callers authorized to view this user, or `null` for an anonymous account.',
    }),
    entityType: z.literal('user'),
  })
  .openapi('UserBase', {
    description:
      'Public profile fields visible to callers authorized to view this user: name, slug, profile images, description, and email address. User lookups and member lists extend this shape with last-seen activity, and member lists also include the membership.',
    example: mockUserBase(),
    'x-tags': schemaTags('embedded', 'users', 'cella'),
  });

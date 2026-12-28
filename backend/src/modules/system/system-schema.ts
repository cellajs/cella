// review:unreviewed

import { z } from '@hono/zod-openapi';
import { roles } from 'shared';
import { userUpdateBodySchema } from '#/modules/user/user-schema';
import { maxLength, translatedError, uniqueIdsSchema } from '#/schemas';

/** What a system admin may change of another user: everything but the user's own preferences. */
export const systemUserUpdateBodySchema = userUpdateBodySchema.omit({ contrast: true, languageCode: true, newsletter: true });

export const sendNewsletterBodySchema = z.object({
  // An empty list is allowed for a `toSelf` preview.
  organizationIds: uniqueIdsSchema(),
  roles: z
    .array(z.enum(roles.all))
    .min(1, translatedError('error:invalid_min_items', { min: 'one', name: 'role' }))
    .max(roles.all.length)
    .refine((items) => new Set(items).size === items.length, translatedError('error:invalid_duplicate_items', { name: 'role' })),
  subject: z.string().trim().min(1).max(maxLength.field),
  content: z.string().max(maxLength.html),
});

import { z } from '@hono/zod-openapi';
import { roles } from 'shared';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { userUpdateBodySchema } from '#/modules/user/user-schema';
import { batchResponseSchema, maxLength, translatedError, uniqueIdsSchema, validEmailSchema } from '#/schemas';

export const inviteBodySchema = z.object({ emails: validEmailSchema.array().min(1).max(50) });

export const systemInviteResponseSchema = batchResponseSchema().extend({ invitationCount: z.number() });

/** What a system admin may change of another user; a preference (`contrast`, `languageCode`, `newsletter`) stays the user's own. */
export const systemUserUpdateBodySchema = userUpdateBodySchema.omit({ contrast: true, languageCode: true, newsletter: true });

export const sendNewsletterBodySchema = z.object({
  // An empty scope is allowed for the explicit toSelf preview mode.
  organizationIds: uniqueIdsSchema(),
  roles: z
    .array(z.enum(roles.all))
    .min(1, translatedError('error:invalid_min_items', { min: 'one', name: 'role' }))
    .max(roles.all.length)
    .refine((items) => new Set(items).size === items.length, translatedError('error:invalid_duplicate_items', { name: 'role' })),
  subject: z.string().max(maxLength.field),
  content: z.string().max(maxLength.html),
});

export const systemRoleBaseSchema = createSelectSchema(systemRolesTable).omit({ createdAt: true });

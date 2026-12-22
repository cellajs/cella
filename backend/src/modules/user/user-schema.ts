// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig, recordFromKeys } from 'shared';
import { objectKeys } from 'shared/utils/object-keys';
import { schemaTags } from '#/core/openapi-helpers';
import { createInsertSchema, createSelectSchema } from '#/db/utils/drizzle-schema';
import { memberCountsSchema } from '#/modules/memberships/helpers/member-counts';
import { memberMembershipSchema } from '#/modules/memberships/memberships-schema';
import { usersTable } from '#/modules/user/user-db';
import { mockUserResponse } from '#/modules/user/user-mocks';
import {
  booleanTransformSchema,
  languageSchema,
  listQuerySchema,
  maxLength,
  orderByQuerySchema,
  validCDNUrlSchema,
  validNameSchema,
  validSlugSchema,
} from '#/schemas';
import { userBaseSchema } from '#/schemas/user-schema-base';

const userFlagKeys = objectKeys(appConfig.defaultUserFlags);
export const userFlagsSchema = z.object(recordFromKeys(userFlagKeys, () => z.boolean()));

export const userSchema = createSelectSchema(usersTable, { email: z.email().nullable(), languageCode: languageSchema, userFlags: userFlagsSchema })
  // A profile, which names no writers: who last changed it stays in the database.
  .omit({ updatedBy: true })
  .extend({
    isAnonymous: z.boolean().openapi({
      description:
        'Whether the account has no verified email address: it authenticates via an anonymous session only, cannot bind invitations, and has a null `email`.',
    }),
    // Actor times from the user's actors row (userSelect)
    lastSeenAt: z.string().nullable(),
    lastSignInAt: z.string().nullable(),
  })
  .openapi('User', {
    description:
      'Full user account including profile, preferences, MFA setting, anonymous flag, and activity timestamps. Returned to the user and system admins; other users receive `UserBase`.',
    example: mockUserResponse(),
    'x-tags': schemaTags('data', 'users', 'cella'),
  });

/** A user as other users see them. */
export const memberUserSchema = userBaseSchema.extend({ lastSeenAt: z.string().nullable() });

export const memberSchema = memberUserSchema.extend({
  membership: memberMembershipSchema,
  /** Present when the members list is fetched with `include=counts`. */
  counts: memberCountsSchema.optional(),
  /** Sent only to the organization's admins, with `include=mfa`: it reveals the accounts without a second factor. */
  mfaRequired: z.boolean().optional(),
});

export const userUpdateBodySchema = createInsertSchema(usersTable, {
  givenName: validNameSchema.nullable(),
  familyName: validNameSchema.nullable(),
  slug: validSlugSchema,
  thumbnailUrl: validCDNUrlSchema.nullable(),
  bannerUrl: validCDNUrlSchema.nullable(),
  languageCode: languageSchema,
  contrast: z.enum(usersTable.contrast.enumValues),
  description: z.string().max(maxLength.html).nullable(),
})
  .pick({
    bannerUrl: true,
    contrast: true,
    description: true,
    givenName: true,
    familyName: true,
    languageCode: true,
    newsletter: true,
    thumbnailUrl: true,
    slug: true,
  })
  .partial();

export const userListQuerySchema = listQuerySchema.extend({
  orderBy: orderByQuerySchema(['id', 'name', 'email', 'role', 'createdAt', 'lastSeenAt'], 'createdAt desc'),
  role: z.enum(appConfig.systemRoles).optional(),
  includeAnonymous: booleanTransformSchema.describe(
    'Include anonymous accounts without a verified email (such as demo accounts); only system admins can set this flag. Other callers see all accounts their roles permit, including anonymous ones.',
  ),
  sharedFirst: booleanTransformSchema.describe(
    "List the users you share an organization with first. Changes only a system admin's list: other callers list only such users.",
  ),
});

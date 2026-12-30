// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { schemaTags } from '#/core/schema-tags';
import { sessionBaseSchema } from '#/modules/auth/core';
import { mockAuthorizedApp, mockMeResponse, mockUploadTokenResponse } from '#/modules/me/me-mocks';
import { inviteeInvitationSchema } from '#/modules/memberships/memberships-schema';
import { userFlagsSchema, userSchema, userUpdateBodySchema } from '#/modules/user/user-schema';
import { validIdSchema, validUuidSchema } from '#/schemas';
import { channelBaseSchema } from '#/schemas/entity-base';
import { mergePatchSchema } from '#/schemas/merge-patch-schema';

export const meSchema = z
  .object({
    user: userSchema,
    isSystemAdmin: z.boolean().openapi({
      description:
        'Whether the user holds the system admin role and the request originates from an allowed IP. System routes also require session step-up verification and may return `step_up_required`.',
    }),
    session: sessionBaseSchema
      .pick({ id: true, expiresAt: true })
      .openapi({ description: 'Active session for this request, with its ID and expiration timestamp.' }),
  })
  .openapi('Me', {
    description: 'Signed-in user profile, system admin status, and active session metadata.',
    example: mockMeResponse(),
    'x-tags': schemaTags('data', 'me', 'cella'),
  });

export const uploadTokenSchema = z
  .object({
    publicBucket: z.boolean().openapi({ description: 'Whether uploads using this template are stored public-read in the public bucket.' }),
    sub: z.string(),
    s3: z.boolean(),
    signed: z
      .object({
        params: z
          .object({
            auth: z.object({
              key: z.string(),
              expires: z.string(),
              /** Bytes one assembly may carry, its request overhead included. */
              max_size: z.int().min(0),
              max_number_of_files: z.int().min(0),
            }),
          })
          .catchall(z.unknown()),
        signature: z.string(),
      })
      .nullable()
      .openapi({ description: 'Assembly params and their signature, or null when the server has no cloud upload configured.' }),
  })
  .openapi('UploadToken', {
    description:
      'Signed upload authorization and storage prefix for a single upload template. Clients request a token before uploading; the template determines public or private bucket storage.',
    example: mockUploadTokenResponse(),
    'x-tags': schemaTags('data', 'me', 'cella'),
  });

export const uploadTokenQuerySchema = z.object({ organizationId: validUuidSchema.optional(), templateId: z.enum(appConfig.uploadTemplateIds) });

export const updateMeBodySchema = userUpdateBodySchema.extend({ userFlags: mergePatchSchema(userFlagsSchema).optional() });

/** The path of one of the caller's pending invitations. */
export const myInvitationParamSchema = z.object({ invitationId: validIdSchema });

export const mePendingInvitationSchema = z.object({
  entity: channelBaseSchema,
  invitation: inviteeInvitationSchema,
  organizationName: z
    .string()
    .nullable()
    .openapi({ description: 'Parent organization name for a channel invitation, or null for an organization invitation.' }),
});

/** The path of one authorized app. */
export const authorizedAppParamSchema = z.object({ authorizedAppId: validIdSchema });

export const authorizedAppSchema = z
  .object({
    id: z.string(),
    clientId: z.string(),
    clientName: z.string(),
    scopes: z.array(z.string()),
    resources: z.array(z.string()),
    createdAt: z.string(),
    expiresAt: z.string().nullable(),
  })
  .openapi({
    description:
      'OAuth client granted consent by the signed-in user, including approved scopes, resources, and expiration. Manageable under Authorized apps in account settings.',
    example: mockAuthorizedApp(),
  });

export type AuthorizedApp = z.infer<typeof authorizedAppSchema>;

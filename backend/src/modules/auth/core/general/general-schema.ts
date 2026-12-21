// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig, roles } from 'shared';
import { federationRefSchema } from '#/modules/auth/core/federations/federations-schema';
import { validEmailSchema } from '#/schemas';

export const emailBodySchema = z.object({ email: validEmailSchema });

export const signInOfferSchema = z.object({
  restrictedMode: z.boolean(),
  retryAfter: z.number().optional(),
  federations: z.array(federationRefSchema).describe('Federations with at least one connected institution for institutional sign-in.'),
  emailEnabled: z.boolean().describe('Whether outbound email is configured on the server.'),
});

export const redeemedLinkSchema = z.object({
  email: z.email(),
  userId: z.string().optional(),
  invitationId: z.string().optional(),
  /** The invited organization's active SSO connection, so the invitee is offered their institution first. */
  ssoConnectionId: z.string().optional(),
  inviterName: z.string().optional().describe('Display name of the user who sent the invitation, including system invitations.'),
  /** What the invitation assigns, for the signed-in user to confirm before accepting with their own account. */
  invitation: z
    .object({
      channelType: z.enum(appConfig.channelEntityTypes),
      /** Where the channel is, so an accept opens it through the notification link. */
      tenantId: z.string(),
      organizationId: z.string(),
      channelId: z.string(),
      channelName: z.string(),
      /** The parent organization's name; absent when the channel is an organization. */
      organizationName: z.string().optional(),
      role: z.enum(roles.all),
    })
    .optional(),
});

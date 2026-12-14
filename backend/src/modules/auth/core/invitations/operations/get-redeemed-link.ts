// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { isFederationKey } from 'shared';
import type { DbContext } from '#/core/context';
import { isFederationConfigured } from '#/modules/auth/core/federations/federations';
import type { redeemedLinkSchema } from '#/modules/auth/core/general/general-schema';
import type { TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { findSsoConnectionByTenant } from '#/modules/connections/connections-queries';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { findInvitationById } from '#/modules/memberships/invitations-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';
import { findUserById } from '#/modules/user/user-queries';

type RedeemedLink = z.infer<typeof redeemedLinkSchema>;

/** What a validated single-use token stands for, including an invitation's sender, channel and role. */
export async function getRedeemedLinkOp(ctx: DbContext, token: TokenModel): Promise<RedeemedLink> {
  // An absent id is left out of the answer: JSON drops an undefined field.
  const link: RedeemedLink = {
    email: token.email,
    userId: token.userId ?? undefined,
    invitationId: token.invitationId ?? undefined,
  };

  if (token.kind === 'invitation' && token.createdBy) {
    const sender = await findUserById(ctx, { id: token.createdBy });
    if (sender) link.inviterName = sender.name;
  }

  if (!token.invitationId) return link;

  const invitation = await findInvitationById(ctx, { id: token.invitationId });
  if (invitation) {
    const { channelType, channelId, organizationId, tenantId } = invitation;
    const [entity, organization, connection] = await Promise.all([
      resolveEntity(ctx, { entityType: channelType, identifier: channelId, tenantId }),
      channelType === 'organization' ? null : resolveEntity(ctx, { entityType: 'organization', identifier: organizationId, tenantId }),
      findSsoConnectionByTenant(ctx, { tenantId }),
    ]);
    // The invitee is offered the sign-in of the invited organization's institution first.
    if (
      connection &&
      (await connectionServes(connection)) &&
      isFederationKey(connection.federation) &&
      isFederationConfigured(connection.federation)
    ) {
      link.ssoConnectionId = connection.id;
    }
    if (entity) {
      link.invitation = {
        channelType,
        tenantId: invitation.tenantId,
        organizationId,
        channelId,
        channelName: entity.name,
        organizationName: organization?.name,
        role: invitation.role,
      };
    }
  }

  return link;
}

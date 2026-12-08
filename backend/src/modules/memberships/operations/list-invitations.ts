import type { z } from '@hono/zod-openapi';
import type { UserContext } from '#/core/context';
import { withCreatorRefs } from '#/modules/actors/actor-refs';
import { tokenPolicies } from '#/modules/auth/core';
import { findInvitationsPaginated } from '#/modules/memberships/invitations-queries';
import type { invitationListQuerySchema } from '#/modules/memberships/memberships-schema';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { requirePeopleRead } from '#/permissions/visible-people';
import type { PageWindow } from '#/utils/list-page';

type ListInvitationsInput = z.infer<typeof invitationListQuerySchema>;

/**
 * A channel's held and pending invitations, for whoever may update it and read its people, as an inviter must. An
 * archived channel still lists them, since a withdrawal stays open there. Each row names the address the invitation
 * went to and nothing about an account that may hold it, not even whether a token was minted, since anyone may create
 * an organization and invite any address. A resend names the row by its id.
 * @throws AppError 403 `forbidden` (`entityType` the channel's) when the caller may not update the channel.
 * @throws AppError 403 `forbidden` (`entityType: 'user'`) when the caller's roles do not read the channel's people.
 */
export async function listInvitationsOp(ctx: UserContext, input: ListInvitationsInput, { offset, limit }: PageWindow) {
  const { channelId, channelType, orderBy } = input;
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'update', { ignoreArchive: true });
  requirePeopleRead(ctx, channelType, entity);

  const { items: rawItems, total } = await findInvitationsPaginated(ctx, {
    organizationId: ctx.var.organization.id,
    channelId: entity.id,
    ...orderBy,
    offset,
    limit,
  });

  // From the last email, never the token: only an address no account holds has one, and a row may not tell them apart.
  const linkMs = tokenPolicies.invitation.ttl.milliseconds();
  const withExpiry = rawItems.map((item) => ({
    ...item,
    linkExpiresAt: item.mailedAt ? new Date(Date.parse(item.mailedAt) + linkMs).toISOString() : null,
  }));

  return { items: await withCreatorRefs(ctx, withExpiry), total };
}

// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import { withCreatorRefs } from '#/modules/actors/actor-refs';
import { tokenPolicies } from '#/modules/auth/core';
import { findInvitationsPage } from '#/modules/memberships/invitations-queries';
import type { invitationListQuerySchema } from '#/modules/memberships/memberships-schema';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { requirePeopleRead } from '#/permissions/visible-people';
import type { PageWindow } from '#/utils/list-page';

type ListInvitationsInput = z.infer<typeof invitationListQuerySchema>;

/**
 * A channel's held and pending invitations, also for an archived channel.
 * A row names the invited address and nothing about an account that may hold it: anyone may invite any address.
 * @throws AppError 403 `forbidden` (`entityType` the channel's) when the caller may not update the channel.
 * @throws AppError 403 `forbidden` (`entityType: 'user'`) when the caller's roles do not read the channel's people.
 */
export async function listInvitationsOp(ctx: UserContext & OrgContext, input: ListInvitationsInput, { offset, limit }: PageWindow) {
  const { channelId, channelType, orderBy } = input;
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'update', { ignoreArchive: true });
  requirePeopleRead(ctx, channelType, entity);

  const { items: rawItems, total } = await findInvitationsPage(ctx, {
    organizationId: ctx.var.organization.id,
    channelId: entity.id,
    ...orderBy,
    offset,
    limit,
  });

  // From `emailedAt`, never the token: only an address without an account has a token, and a row must not show which.
  const linkMs = tokenPolicies.invitation.ttl.milliseconds();
  const withExpiry = rawItems.map((item) => ({
    ...item,
    linkExpiresAt: item.emailedAt ? new Date(Date.parse(item.emailedAt) + linkMs).toISOString() : null,
  }));

  return { items: await withCreatorRefs(ctx, withExpiry), total };
}

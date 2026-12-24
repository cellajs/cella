// review:unreviewed

import type { UserContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { findPendingInvitationsByUser } from '#/modules/memberships/invitations-queries';
import { channelBaseSchema } from '#/schemas/entity-base';
import { pick } from '#/utils/pick';

/** The user's open invitations with channels and inviters. */
export async function listMyInvitationsOp(ctx: UserContext) {
  const rawItems = await findPendingInvitationsByUser(ctx, { userId: ctx.var.user.id });
  const invitations = await withActorRefs(
    ctx,
    rawItems.map((item) => item.invitation),
  );

  return rawItems.flatMap(({ channel, organizationName }, index) => {
    const { createdBy, ...invitation } = invitations[index];
    const entity = pick(channel, channelBaseSchema.keyof().options);
    return createdBy ? [{ entity, organizationName, invitation: { ...invitation, createdBy } }] : [];
  });
}

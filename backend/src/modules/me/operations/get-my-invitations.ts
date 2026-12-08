import type { UserContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { findPendingInvitationsByUser } from '#/modules/memberships/invitations-queries';
import { dropLapsedInvitations } from '#/modules/memberships/operations/drop-lapsed-invitations';
import { channelBaseSchema } from '#/schemas/entity-base';
import { pick } from '#/utils/pick';

/**
 * The user's open invitations with their channels and inviters. One whose sender may no longer send it lapses here as
 * at its accept, and one whose inviter no longer resolves is left out.
 */
export async function getMyInvitationsOp(ctx: UserContext) {
  const rawItems = await dropLapsedInvitations(ctx, await findPendingInvitationsByUser(ctx, { userId: ctx.var.user.id }));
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

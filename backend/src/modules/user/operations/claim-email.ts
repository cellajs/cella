// review status:unreviewed

import type { DbContext } from '#/core/context';
import { deleteInvitationTokens } from '#/modules/auth/core';
import { bindInvitationsByEmail } from '#/modules/memberships/invitations-queries';

/**
 * Binds the pending, unbound invitations addressed to `email` to the user and deletes their tokens; idempotent.
 * Call it only once the user has proven the inbox: an unproven claim lets anyone capture another person's invitations.
 */
export const claimEmailForUser = async (ctx: DbContext, { userId, email }: { userId: string; email: string }) => {
  const invitationIds = await bindInvitationsByEmail(ctx, { email, userId });
  await deleteInvitationTokens(ctx, { invitationIds });
  return invitationIds;
};

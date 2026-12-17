// review:unreviewed

import type { DbContext } from '#/core/context';
import { deleteInvitationTokens, deleteSystemInvitationTokens } from '#/modules/auth/core';
import { collectInvitationsByEmail } from '#/modules/memberships/invitations-queries';

/**
 * Collects the pending, unbound invitations addressed to `email` for the user and deletes their tokens, and the address's
 * system invitations with them; idempotent.
 * Call it only once the user has proven the inbox: a collect without that proof lets anyone capture another person's invitations.
 */
export const collectEmailInvitations = async (ctx: DbContext, { userId, email }: { userId: string; email: string }) => {
  const invitationIds = await collectInvitationsByEmail(ctx, { email, userId });
  await deleteInvitationTokens(ctx, { invitationIds });
  await deleteSystemInvitationTokens(ctx, { email });
  return invitationIds;
};

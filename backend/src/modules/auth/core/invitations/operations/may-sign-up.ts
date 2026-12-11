// review status:unreviewed

import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { hasLiveSystemInvitationToken } from '#/modules/auth/core/tokens/tokens-queries';
import { findOpenInvitationByEmail } from '#/modules/memberships/invitations-queries';

interface SignUpEmailOpts {
  email: string;
}

/** Whether an invitation to the address stands; a membership invitation outlives its emailed token. */
export const hasPendingInvitation = async (ctx: DbContext, { email }: SignUpEmailOpts) => {
  if (await findOpenInvitationByEmail(ctx, { email })) return true;

  return hasLiveSystemInvitationToken(ctx, { email });
};

/** Whether a new account may be created for the address; a sign-up checks again when it completes. */
export const maySignUp = async (ctx: DbContext, { email }: SignUpEmailOpts) => appConfig.has.selfRegistration || hasPendingInvitation(ctx, { email });

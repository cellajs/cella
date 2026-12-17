// review:unreviewed

import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { hasActiveSystemInvitationToken } from '#/modules/auth/core/tokens/tokens-queries';
import { findInstitutionConnections } from '#/modules/connections/connections-queries';
import { findOpenInvitationByEmail } from '#/modules/memberships/invitations-queries';

interface SignUpEmailOpts {
  email: string;
}

/** Whether an invitation to the address stands; a membership invitation outlives its emailed token. */
export const hasPendingInvitation = async (ctx: DbContext, { email }: SignUpEmailOpts) => {
  if (await findOpenInvitationByEmail(ctx, { email })) return true;

  return hasActiveSystemInvitationToken(ctx, { email });
};

interface SignUpOpts extends SignUpEmailOpts {
  /** The connection whose institution asserted the address in the asking browser, as its recovery link carries it. */
  assertedThrough?: string | null;
}

/** Whether the institution takes new people in: an active connection of a serving tenant with `jitProvisioning`. */
const provisionsNewPeople = async (ctx: DbContext, connectionId: string) => {
  const [connection] = await findInstitutionConnections(ctx, { tenantIds: [], connectionIds: [connectionId] });
  return !!connection?.jitProvisioning;
};

/** Whether a new account may be created for the address; a sign-up checks again when it completes. */
export const maySignUp = async (ctx: DbContext, { email, assertedThrough }: SignUpOpts) =>
  appConfig.has.selfRegistration ||
  (await hasPendingInvitation(ctx, { email })) ||
  (!!assertedThrough && (await provisionsNewPeople(ctx, assertedThrough)));

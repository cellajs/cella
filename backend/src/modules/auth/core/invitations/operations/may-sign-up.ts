// review:unreviewed

import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { findInstitutionConnections } from '#/modules/connections/connections-queries';
import { findOpenInvitationByEmail } from '#/modules/memberships/invitations-queries';
import { hasApprovedWaitlistSubmission } from '#/modules/submissions/submissions-queries';

interface SignUpEmailOpts {
  email: string;
}

/** Whether a membership invitation to the address or the approval of its waitlist submission stands; neither ends with an emailed link. */
export const hasPendingInvitation = async (ctx: DbContext, { email }: SignUpEmailOpts) => {
  if (await findOpenInvitationByEmail(ctx, { email })) return true;

  return hasApprovedWaitlistSubmission(ctx, { email });
};

interface SignUpOpts extends SignUpEmailOpts {
  /** The connection whose institution asserted the address in the asking browser, as its recovery link carries it. */
  assertedThrough?: string | null;
}

/** Whether the institution takes new people in: an active connection of a serving tenant with `jitProvisioning`. */
const provisionsNewPeople = async (ctx: DbContext, connectionId: string) => {
  const [connection] = await findInstitutionConnections(ctx, { organizationIds: [], connectionIds: [connectionId] });
  return !!connection?.jitProvisioning;
};

/** Whether a new account may be created for the address; a sign-up checks again when it completes. */
export const maySignUp = async (ctx: DbContext, { email, assertedThrough }: SignUpOpts) =>
  appConfig.has.selfRegistration ||
  (await hasPendingInvitation(ctx, { email })) ||
  (!!assertedThrough && (await provisionsNewPeople(ctx, assertedThrough)));

// review status:unreviewed

import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { hasPendingInvitation } from '#/modules/auth/core/invitations/operations/may-sign-up';
import { provesAddress } from '#/modules/auth/flows/sso/helpers/address-authority';
import { newUserFromProfile } from '#/modules/auth/flows/sso/helpers/transform-sso-claims';
import type { SsoSignInFacts } from '#/modules/auth/flows/sso/operations/complete-sso-sign-in';
import { insertSsoMembership } from '#/modules/auth/flows/sso/operations/insert-sso-membership';
import { rememberSsoCollision } from '#/modules/auth/flows/sso/operations/sso-recovery';
import { findOpenOrganizationInvitation } from '#/modules/memberships/invitations-queries';
import { findOrganizationByTenant } from '#/modules/organization/organization-queries';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';
import { insertIdentity } from '#/modules/user/identities-queries';
import { createAccount } from '#/modules/user/operations/create-account';
import { findUserByEmail, findUserById } from '#/modules/user/user-queries';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

/**
 * Creates the account of a first SSO sign-in; with `jitProvisioning` it joins the organization with the claims' role,
 * unless an open invitation there names the role.
 * @throws AppError 400 `sso_email_missing` without an address, 409 `sso_email_unproven` for an address the institution
 *   does not prove, 409 `sso_email_exists` when an account holds it, 403 `sign_up_restricted` when neither the
 *   connection nor an invitation admits the address.
 */
export const createSsoAccount = async (
  ctx: RequestContext,
  { federation, connection, claims, profile, snapshot }: SsoSignInFacts,
): Promise<UserWithActorTimes> => {
  const email = profile.email;
  if (!email) throw new AppError(400, 'sso_email_missing', 'warn', { meta: { authMethod: federation.key } });

  // Refused before the lookup: the refusal tells nothing about who holds the address.
  if (!provesAddress(federation, connection, email)) {
    rememberSsoCollision(ctx, { email, connectionId: connection.id });
    throw new AppError(409, 'sso_email_unproven', 'warn', { meta: { authMethod: federation.key } });
  }

  // The holder signs in with their own method and connects the institution account from the account page.
  if (await findUserByEmail(dbCtx, { email })) {
    rememberSsoCollision(ctx, { email, connectionId: connection.id });
    throw new AppError(409, 'sso_email_exists', 'warn', { meta: { authMethod: federation.key } });
  }

  if (!connection.jitProvisioning && !(await hasPendingInvitation(dbCtx, { email }))) {
    throw new AppError(403, 'sign_up_restricted', 'info', { meta: { authMethod: federation.key } });
  }

  const organization = await findOrganizationByTenant(dbCtx, { tenantId: connection.tenantId });

  const created = await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const user = await createAccount(txCtx, { newUser: newUserFromProfile({ ...profile, email }), via: federation.key });

    const at = getIsoDate();
    await insertIdentity(txCtx, {
      values: {
        userId: user.id,
        kind: 'sso',
        provider: federation.key,
        subject: claims.sub,
        email,
        connectionId: connection.id,
        data: snapshot,
        provenAt: at,
        lastSignInAt: at,
      },
    });

    if (connection.jitProvisioning && organization && !(await findOpenOrganizationInvitation(txCtx, { email, organizationId: organization.id }))) {
      await insertSsoMembership(txCtx, { userId: user.id, organization, federation, connection, claims });
    }

    return user;
  });

  log.info('User provisioned through SSO', { userId: created.id, authMethod: federation.key, connectionId: connection.id });

  const user = await findUserById(dbCtx, { id: created.id });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user' });
  return user;
};

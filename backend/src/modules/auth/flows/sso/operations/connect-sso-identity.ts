// review status:unreviewed

import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { spendConnectToken } from '#/modules/auth/flows/oauth/operations/spend-connect-token';
import { provesAddress } from '#/modules/auth/flows/sso/helpers/address-authority';
import type { SsoSignInFacts } from '#/modules/auth/flows/sso/operations/complete-sso-sign-in';
import { insertSsoMembership } from '#/modules/auth/flows/sso/operations/insert-sso-membership';
import { findMembershipsByUserIdsAndChannel } from '#/modules/memberships/memberships-queries';
import { findOrganizationByTenant } from '#/modules/organization/organization-queries';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';
import type { IdentityModel } from '#/modules/user/identities-db';
import { insertIdentity, updateIdentity } from '#/modules/user/identities-queries';
import { addProvenEmail } from '#/modules/user/operations/email-proof';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

/** Records a sign-in on an SSO identity and refreshes its address, claims snapshot and connection. */
export const touchSsoIdentity = async (
  identity: IdentityModel,
  { profile, snapshot, connection }: Pick<SsoSignInFacts, 'profile' | 'snapshot' | 'connection'>,
) => {
  await updateIdentity(dbCtx, {
    id: identity.id,
    values: { lastSignInAt: getIsoDate(), email: profile.email ?? identity.email, data: snapshot, connectionId: connection.id },
  });
};

/**
 * Connects an institution account to the user the `oauth-connect` token names; the new identity is verified at once.
 * @throws AppError 401 `oauth-connect_not_found` without a live connect token, 409 `oauth_conflict` when the institution account
 *   belongs to another user, and `addProvenEmail`'s 409 when another account holds the asserted address.
 */
export const connectSsoIdentity = async (
  ctx: RequestContext,
  { federation, connection, claims, profile, snapshot, identity }: SsoSignInFacts,
): Promise<UserWithActorTimes> => {
  const user = await spendConnectToken(ctx);

  if (identity) {
    if (identity.userId !== user.id) throw new AppError(409, 'oauth_conflict', 'warn');
    await touchSsoIdentity(identity, { profile, snapshot, connection });
    return user;
  }

  const organization = await findOrganizationByTenant(dbCtx, { tenantId: connection.tenantId });

  await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const at = getIsoDate();
    await insertIdentity(txCtx, {
      values: {
        userId: user.id,
        kind: 'sso',
        provider: federation.key,
        subject: claims.sub,
        email: profile.email ?? null,
        connectionId: connection.id,
        data: snapshot,
        provenAt: at,
        lastSignInAt: at,
      },
    });

    if (profile.email && profile.email !== user.email && provesAddress(federation, connection, profile.email)) {
      await addProvenEmail(txCtx, { userId: user.id, email: profile.email, via: federation.key });
    }

    if (connection.jitProvisioning && organization) {
      const [existing] = await findMembershipsByUserIdsAndChannel(txCtx, { userIds: [user.id], channelId: organization.id });
      if (!existing) await insertSsoMembership(txCtx, { userId: user.id, organization, federation, connection, claims });
    }
  });

  invalidateCache.user(user.id);
  sendAccountSecurityEmail(user, 'provider-connected', { provider: federation.name });
  log.info('SSO identity connected', { userId: user.id, authMethod: federation.key, connectionId: connection.id });

  return user;
};

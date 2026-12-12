// review status:unreviewed

import { appConfig, type EnabledOAuthProvider, isAuthMethodEnabled } from 'shared';
import type { UserContext } from '#/core/context';
import { findNewDevices } from '#/modules/auth/core/devices/devices-queries';
import { isFederationConfigured, isFederationKey } from '#/modules/auth/core/federations/federations';
import { sessionLifetime } from '#/modules/auth/core/sessions/operations/create-session';
import { findUserSessions } from '#/modules/auth/core/sessions/sessions-queries';
import { findPasskeysByUser } from '#/modules/auth/flows/passkeys/passkeys-queries';
import { findTotp } from '#/modules/auth/flows/totps/totps-queries';
import { findInstitutionConnections } from '#/modules/connections/connections-queries';
import { findSsoIdentities, findVerifiedOAuthIdentities } from '#/modules/user/identities-queries';
import { findSecondaryEmails } from '#/modules/user/user-queries';
import { isoDateAgo } from '#/utils/iso-date';

const newDeviceWindow = sessionLifetime;

const isEnabledProvider = (provider: string): provider is EnabledOAuthProvider =>
  appConfig.enabledOAuthProviders.includes(provider as EnabledOAuthProvider);

/** The user's sessions without their secret, revoked and expired ones included until the sweep removes them. */
const readSessions = async (ctx: UserContext) => {
  const userId = ctx.var.user.id;
  const createdAfter = isoDateAgo(newDeviceWindow);

  const [sessions, newDevices] = await Promise.all([findUserSessions(ctx, { userId }), findNewDevices(ctx, { userId, createdAfter })]);
  const newDeviceHashes = new Set(newDevices.map(({ deviceIdHash }) => deviceIdHash));

  return sessions.map((session) => ({
    ...session,
    current: session.id === ctx.var.session.id,
    newDevice: session.deviceIdHash !== null && newDeviceHashes.has(session.deviceIdHash),
  }));
};

/** TOTP keeps the time step of its newest accepted code: the start of that step stands for its last use. */
const readSignInMethods = async (ctx: UserContext, userId: string) => {
  const [passkeys, totpRow, oauth, ssoIdentities] = await Promise.all([
    findPasskeysByUser(ctx, { userId }),
    findTotp(ctx, { userId }),
    findVerifiedOAuthIdentities(ctx, { userId }),
    findSsoIdentities(ctx, { userId }),
  ]);
  const stepMs = appConfig.totp.intervalInSeconds * 1000;
  const totp = totpRow
    ? { createdAt: totpRow.createdAt, lastUsedAt: totpRow.lastUsedStep === null ? null : new Date(totpRow.lastUsedStep * stepMs).toISOString() }
    : null;
  return { passkeys, totp, oauth, ssoIdentities };
};

/** The signed-in user's sign-in methods, institutions and sessions. */
export async function getMyAuthOp(ctx: UserContext) {
  const sessions = await readSessions(ctx);
  const secondaryEmails = await findSecondaryEmails(ctx, { userId: ctx.var.user.id, primary: ctx.var.user.email });
  const { oauth, ssoIdentities, ...methods } = await readSignInMethods(ctx, ctx.var.user.id);
  const oauthIdentities = oauth.flatMap(({ provider, ...identity }) => (isEnabledProvider(provider) ? [{ provider, ...identity }] : []));

  // Tenants whose sign-in policy refuses the session are not in `memberships`; an SSO identity lists their institution.
  const tenantIds = [...new Set(ctx.var.memberships.map(({ tenantId }) => tenantId))];
  const connectionIds = ssoIdentities.flatMap(({ connectionId }) => connectionId ?? []);
  const identityAt = (connectionId: string) => {
    const identity = ssoIdentities.find((sso) => sso.connectionId === connectionId);
    if (!identity) return null;
    return { id: identity.id, email: identity.email, createdAt: identity.createdAt, lastUsedAt: identity.lastSignInAt };
  };
  const connections = isAuthMethodEnabled('sso') ? await findInstitutionConnections(ctx, { tenantIds, connectionIds }) : [];
  const institutions = connections.flatMap(({ id, name, federation }) =>
    isFederationKey(federation) && isFederationConfigured(federation)
      ? [{ connectionId: id, name, federation: { key: federation, name: appConfig.federations[federation].name }, identity: identityAt(id) }]
      : [],
  );

  return { ...methods, oauthIdentities, institutions, secondaryEmails, sessions };
}

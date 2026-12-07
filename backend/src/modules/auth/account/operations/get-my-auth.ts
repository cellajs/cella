import { appConfig, type EnabledOAuthProvider, isStrategyEnabled } from 'shared';
import type { UserContext } from '#/core/context';
import { findNewDevices } from '#/modules/auth/core/devices/devices-queries';
import { isFederationConfigured, isFederationKey } from '#/modules/auth/core/federations/federations';
import { sessionLifetime } from '#/modules/auth/core/sessions/operations/create-session';
import { findUserSessions } from '#/modules/auth/core/sessions/sessions-queries';
import { findPasskeysByUser } from '#/modules/auth/flows/passkeys/passkeys-queries';
import { findTotp } from '#/modules/auth/flows/totps/totps-queries';
import { findActiveSsoConnectionsByTenants } from '#/modules/connections/connections-queries';
import { findSsoIdentities, findVerifiedOAuthIdentities } from '#/modules/user/identities-queries';
import { isoDateAgo } from '#/utils/iso-date';

/** How long a browser counts as new in the sessions list: one session lifetime. */
const newDeviceWindow = sessionLifetime;

const isEnabledProvider = (provider: string): provider is EnabledOAuthProvider =>
  appConfig.enabledOAuthProviders.includes(provider as EnabledOAuthProvider);

/**
 * The user's sessions, newest first and without their secret: live, expired and revoked ones until the sweep removes
 * them, each flagged with `current` and `newDevice`. A device is new when its first sign-in falls within
 * {@link newDeviceWindow} and the user has an older device: an account's first browser never counts.
 */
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

/**
 * The user's passkeys as a response carries them, the TOTP's dates, verified OAuth identities and SSO identities. TOTP
 * keeps the time step of its newest accepted code: the start of that step stands for its last use.
 */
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

/**
 * How the signed-in user signs in, for the account page: passkeys, TOTP, the identities of enabled OAuth providers, the
 * institutions of the user's tenants that serve them, or refuse only this sign-in by their policy, with the identity
 * held through each, and the sessions list.
 */
export async function getMyAuthOp(ctx: UserContext) {
  const sessions = await readSessions(ctx);
  const { oauth, ssoIdentities, ...methods } = await readSignInMethods(ctx, ctx.var.user.id);
  const oauthIdentities = oauth.flatMap(({ provider, ...identity }) => (isEnabledProvider(provider) ? [{ provider, ...identity }] : []));

  // A tenant whose sign-in policy refuses the session still offers its institution: connecting it is the way in.
  const refusedByPolicy = [...ctx.var.refusedTenants].flatMap(([tenantId, { reason }]) => (reason === 'sso_required' ? [tenantId] : []));
  const tenantIds = [...new Set([...ctx.var.memberships.map(({ tenantId }) => tenantId), ...refusedByPolicy])];
  const identityAt = (connectionId: string) => {
    const identity = ssoIdentities.find((sso) => sso.connectionId === connectionId);
    return identity ? { email: identity.email, createdAt: identity.createdAt, lastUsedAt: identity.lastSignInAt } : null;
  };
  const connections = isStrategyEnabled('sso') ? await findActiveSsoConnectionsByTenants(ctx, { tenantIds }) : [];
  const institutions = connections.flatMap(({ id, name, federation }) =>
    isFederationKey(federation) && isFederationConfigured(federation)
      ? [{ connectionId: id, name, federation: { key: federation, name: appConfig.federations[federation].name }, identity: identityAt(id) }]
      : [],
  );

  return { ...methods, oauthIdentities, institutions, sessions };
}

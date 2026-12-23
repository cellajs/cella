// review:unreviewed

import { appConfig, isAuthMethodEnabled, isFederationKey } from 'shared';
import type { UserContext } from '#/core/context';
import { findNewDevices } from '#/modules/auth/core/devices/devices-queries';
import { isFederationConfigured } from '#/modules/auth/core/federations/federations';
import { sessionLifetime } from '#/modules/auth/core/sessions/operations/create-session';
import { findUserSessions } from '#/modules/auth/core/sessions/sessions-queries';
import { findPasskeysByUser } from '#/modules/auth/flows/passkeys/passkeys-queries';
import { findTotp } from '#/modules/auth/flows/totps/totps-queries';
import { findInstitutionConnections } from '#/modules/connections/connections-queries';
import { findSsoIdentities } from '#/modules/user/identities-queries';
import { findSecondaryEmails } from '#/modules/user/user-queries';
import { isoDateAgo } from '#/utils/iso-date';

const newDeviceWindow = sessionLifetime;

/** Returns the user's sessions (secret omitted), including revoked and expired rows until swept. */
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

/** TOTP stores the time step of its newest accepted code; the start of that step is its `lastUsedAt`. */
const readSignInMethods = async (ctx: UserContext, userId: string) => {
  const [passkeys, totpRow, ssoIdentities] = await Promise.all([
    findPasskeysByUser(ctx, { userId }),
    findTotp(ctx, { userId }),
    findSsoIdentities(ctx, { userId }),
  ]);
  const stepMs = appConfig.totp.intervalInSeconds * 1000;
  const totp = totpRow
    ? { createdAt: totpRow.createdAt, lastUsedAt: totpRow.lastUsedStep === null ? null : new Date(totpRow.lastUsedStep * stepMs).toISOString() }
    : null;
  return { passkeys, totp, ssoIdentities };
};

/** The signed-in user's sign-in methods, institutions and sessions. */
export async function getMyAuthOp(ctx: UserContext) {
  const sessions = await readSessions(ctx);
  const secondaryEmails = await findSecondaryEmails(ctx, { userId: ctx.var.user.id, primary: ctx.var.user.email });
  const { ssoIdentities, ...methods } = await readSignInMethods(ctx, ctx.var.user.id);

  // Tenants whose sign-in methods reject the session are absent from `memberships`; SSO identities still include their institution.
  const organizationIds = [...new Set(ctx.var.memberships.map(({ organizationId }) => organizationId))];
  const connectionIds = ssoIdentities.flatMap(({ connectionId }) => connectionId ?? []);
  const identitiesAt = (connectionId: string) =>
    ssoIdentities
      .filter((sso) => sso.connectionId === connectionId)
      .map(({ id, email, createdAt, lastSignInAt }) => ({ id, email, createdAt, lastUsedAt: lastSignInAt }));
  const connections = isAuthMethodEnabled('sso') ? await findInstitutionConnections(ctx, { organizationIds, connectionIds }) : [];
  const institutions = connections.flatMap(({ id, name, federation }) =>
    isFederationKey(federation) && isFederationConfigured(federation)
      ? [{ connectionId: id, name, federation: { key: federation, name: appConfig.federations[federation].name }, identities: identitiesAt(id) }]
      : [],
  );

  return { ...methods, institutions, secondaryEmails, sessions };
}

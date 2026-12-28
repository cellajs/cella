// review:unreviewed

import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { maxLength } from '#/db/utils/constraints';
import { deviceColumns } from '#/lib/request-device';
import { recordAct } from '#/modules/activities/record-act';
import { type AuthMethod, isSecondFactor, type StepUpProof } from '#/modules/auth/core/auth-methods';
import { recordDevice } from '#/modules/auth/core/devices/operations/record-device';
import { type NewDevice, sendSignInEmails } from '#/modules/auth/core/devices/operations/send-sign-in-emails';
import { getAuthCookie, setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { collectSignInContext, type SignInContext } from '#/modules/auth/core/sessions/helpers/sign-in-context';
import { findSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { revokeSessions } from '#/modules/auth/core/sessions/operations/revoke-sessions';
import type { SessionKind } from '#/modules/auth/core/sessions/sessions-db';
import { findActiveSessionsHeldByUser, insertSession } from '#/modules/auth/core/sessions/sessions-queries';
import { stepUpWindow } from '#/modules/auth/core/step-up/helpers/step-up';
import { findSystemRole } from '#/modules/system/system-queries';
import type { UserModel } from '#/modules/user/user-db';
import { findLastSignInAt, updateLastSignInAt } from '#/modules/user/user-queries';
import { hashDeviceIdForUser, hashIpForUser, hashSubnet } from '#/utils/hash-pii';
import { hashToken, newHashedToken } from '#/utils/hash-token';
import { toSubnet } from '#/utils/ip-subnet';
import { getIsoDate, isoDateIn } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { isSystemAdminAddress } from '#/utils/system-admin-address';
import { TimeSpan } from '#/utils/time-span';

/** Sessions are written on the base pool: tests and scripts create them without a request. */
const dbCtx = { var: { db: baseDb } };

/** How long a session lasts; its cookie expires with the session. */
export const sessionLifetime = new TimeSpan(1, 'w');

/**
 * Revokes the oldest active sessions over the cap before a sign-in inserts one; embedded sessions have their own cap.
 * Concurrent sign-ins may exceed the cap by one.
 */
export const revokeExcessSessions = async (userId: string, { embedded = false }: { embedded?: boolean } = {}): Promise<void> => {
  const cap = embedded ? appConfig.maxEmbeddedSessionsPerUser : appConfig.maxSessionsPerUser;
  const excess = await findActiveSessionsHeldByUser(dbCtx, { userId, embedded, offset: cap - 1 });
  if (excess.length === 0) return;

  await revokeSessions(dbCtx, { userId, sessionIds: excess.map(({ id }) => id), reason: 'session_cap', by: null });
};

/** Must run before `lastSignInAt` changes; a failure skips the new sign-in email and never fails the sign-in. */
const recordNewDevice = async (userId: string, deviceId: string): Promise<NewDevice | null> => {
  try {
    const { deviceIdHash, isNew } = await recordDevice(userId, deviceId);
    if (!isNew) return null;
    const previousSignInAt = (await findLastSignInAt(dbCtx, { userId })) ?? null;
    return { deviceIdHash, previousSignInAt };
  } catch (err) {
    log.error('Failed to record device on sign-in', { userId, err });
    return null;
  }
};

/** What a sign-in may record on the session besides its method. */
export interface SessionExtras {
  /** Starts the session stepped up: the second factor of a passkey sign-in or an MFA completion, or `sso` for an institution's MFA. */
  steppedUpVia?: StepUpProof | null;
  /** ISO time of the step-up proof, default now; an institution's MFA dates from its authentication. */
  steppedUpAt?: string;
  /** The connection (an institution's trust) an SSO sign-in came through. */
  connectionId?: string | null;
  /** When the session ends, within `sessionLifetime`: a demo session ends with its tenant. */
  expiresAt?: string;
}

/** An embedded session's partition, by its browser key; such a session counts only against the embedded cap. */
interface EmbeddedSession {
  browserKey: string;
  /** Whether the platform loaded the page before the person opened it. */
  preload: boolean;
}

/** Stores a session and returns what its cookies need; the row keeps only the secret's hash, never the raw secret. */
export const createSession = async (
  user: Pick<UserModel, 'id'>,
  context: SignInContext,
  authMethod: AuthMethod,
  { steppedUpVia = null, steppedUpAt, connectionId = null, expiresAt: endsAt }: SessionExtras = {},
  embedded?: EmbeddedSession,
) => {
  const { rawIp, regionCode, asn, asnName, device, deviceId } = context;
  const kind: SessionKind = isSecondFactor(steppedUpVia) ? 'mfa' : 'regular';

  // The raw IP is never persisted.
  const subnet = rawIp ? toSubnet(rawIp) : null;

  const { raw: sessionSecret, hash: secretHash } = newHashedToken();
  const stepUp = steppedUpVia ? newHashedToken() : null;

  const sessionId = generateId();
  const now = getIsoDate();
  const lifetimeEnd = isoDateIn(sessionLifetime);
  const expiresAt = endsAt && endsAt < lifetimeEnd ? endsAt : lifetimeEnd;
  const timeSpan = new TimeSpan(Date.parse(expiresAt) - Date.now(), 'ms');
  const browserKeyHash = embedded ? hashToken(embedded.browserKey) : null;
  const session = {
    id: sessionId,
    secretHash,
    userId: user.id,
    kind,
    ...deviceColumns(device),
    deviceOsVersion: device.osVersion,
    authMethod,
    ipHash: rawIp ? hashIpForUser(rawIp, user.id) : null,
    ipSubnetHash: subnet ? hashSubnet(subnet) : null,
    ipRegionCode: regionCode,
    ipAsn: asn,
    ipAsnName: asnName?.slice(0, maxLength.field) ?? null,
    deviceIdHash: deviceId ? hashDeviceIdForUser(deviceId, user.id) : null,
    browserKeyHash,
    createdAt: now,
    expiresAt,
    steppedUpAt: steppedUpVia ? (steppedUpAt ?? now) : null,
    steppedUpVia,
    steppedUpSecretHash: stepUp?.hash ?? null,
    connectionId,
  };

  // A browser holds at most one active ordinary session; a launch records no device and replaces no session.
  if (session.deviceIdHash) {
    const replaced = await findActiveSessionsHeldByUser(dbCtx, { userId: user.id, embedded: false, deviceIdHash: session.deviceIdHash });
    await revokeSessions(dbCtx, { userId: user.id, sessionIds: replaced.map(({ id }) => id), reason: 'replaced', by: null });
  }
  await revokeExcessSessions(user.id, { embedded: !!browserKeyHash });

  await insertSession(dbCtx, { values: session });

  const newDevice = deviceId ? await recordNewDevice(user.id, deviceId) : null;

  await updateLastSignInAt(dbCtx, { userId: user.id, lastSignInAt: getIsoDate() });

  return { sessionId, sessionSecret, stepUpCookie: stepUp?.raw, timeSpan, newDevice, kind };
};

interface StartSessionOpts {
  authMethod: AuthMethod;
  extras: SessionExtras;
  embedded?: EmbeddedSession;
}

/**
 * Rejects a system admin's sign-in from an address outside the IP allow-list.
 * @returns Whether the user is a system admin.
 * @throws AppError 403 `system_access_forbidden`.
 */
export const requireSystemAdminAddress = async (ctx: RequestContext, user: Pick<UserModel, 'id'>) => {
  const isSystemAdmin = !!(await findSystemRole(dbCtx, { userId: user.id, role: 'admin' }));
  if (isSystemAdmin && !isSystemAdminAddress(ctx)) throw new AppError(403, 'system_access_forbidden', 'warn');
  return isSystemAdmin;
};

/**
 * Stores a session once a system admin passes the IP allow-list, then sends the sign-in emails.
 * @throws Error for an account with MFA on whose sign-in proved no second factor: such a sign-in ends in an MFA challenge.
 */
const startSession = async (ctx: RequestContext, user: UserModel, { authMethod, extras, embedded }: StartSessionOpts) => {
  const isSystemAdmin = await requireSystemAdminAddress(ctx, user);

  if (user.mfaRequired && !isSecondFactor(extras.steppedUpVia) && !embedded) {
    throw new Error(`A ${authMethod} sign-in alone starts no session for an account with MFA on`);
  }

  const context = await collectSignInContext(ctx, { embedded: !!embedded });
  const created = await createSession(user, context, authMethod, extras, embedded);
  await recordAct('auth.sign_in', {
    outcome: 'success',
    actorId: user.id,
    subject: { entityType: 'user', id: user.id },
    details: { authMethod, kind: created.kind, embedded: !!embedded, preload: embedded?.preload },
  });

  sendSignInEmails({ user, isSystemAdmin, context, authMethod, newDevice: created.newDevice });

  log.info('User signed in', { authMethod });
  return created;
};

/** Signs the user in on this browser and ends the ordinary session the request presents, another account's too. */
export const setUserSession = async (ctx: RequestContext, user: UserModel, authMethod: AuthMethod, extras: SessionExtras = {}) => {
  const presented = await findSession(ctx, { embedded: false });
  const { sessionSecret, stepUpCookie, timeSpan } = await startSession(ctx, user, { authMethod, extras });
  if (presented) {
    await revokeSessions(dbCtx, { userId: presented.session.userId, sessionIds: [presented.session.id], reason: 'replaced', by: null });
  }

  setAuthCookie(ctx, 'session', sessionSecret, timeSpan);
  if (stepUpCookie) setAuthCookie(ctx, 'session-step-up', stepUpCookie, stepUpWindow);
};

/** Starts an embedded session from an LTI launch, with no MFA challenge or step-up, and ends no ordinary session. */
export const setEmbeddedSession = async (
  ctx: RequestContext,
  user: UserModel,
  { connectionId, ...embedded }: EmbeddedSession & { connectionId: string },
) => (await startSession(ctx, user, { authMethod: 'lti', extras: { connectionId }, embedded })).sessionSecret;

/** Refreshes or sets this partition's browser key; of two first launches at once, the earlier frame's key is lost. */
export const keepBrowserKey = (ctx: RequestContext) => {
  const browserKey = getAuthCookie(ctx, 'embedded-browser-key') ?? newHashedToken().raw;
  setAuthCookie(ctx, 'embedded-browser-key', browserKey, sessionLifetime);
  return browserKey;
};

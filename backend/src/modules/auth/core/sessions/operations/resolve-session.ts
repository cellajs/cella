// review:unreviewed

import type { Context } from 'hono';
import { embeddedSessionHeader, embeddedSessionParam } from 'shared/embedded-session';
import { AppError } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { loadCachedSession } from '#/middlewares/guard/session-cache';
import { getAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import type { SessionFacts, SessionModel } from '#/modules/auth/core/sessions/sessions-db';
import { findSessionBySecret } from '#/modules/auth/core/sessions/sessions-queries';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';
import { hashToken } from '#/utils/hash-token';
import { isExpiredDate } from '#/utils/is-expired-date';
import { safeEqual } from '#/utils/safe-equal';

// Session lookups run on the base pool for both API requests and standalone services.
const dbCtx = { var: { db: baseDb } };

/** Resolved active session and user facts for an authenticated request. */
export interface ResolvedSession {
  session: SessionFacts;
  /** Browser key hash bound to an embedded session; null for standard sessions. */
  browserKeyHash: string | null;
  user: UserWithActorTimes;
  /** Whether the user holds the system admin role (still requires an allowlisted IP per request). */
  hasSystemRole: boolean;
  /** `actors.bindings_version` snapshot for validating cached memberships. */
  bindingsVersion: string;
  /** Organization of the SSO or LTI connection that created the session, or null. */
  connectionOrganizationId: string | null;
}

/** Returns the rejection reason for an inactive session row, or null while active. */
export const sessionRejection = (
  row: Pick<SessionModel, 'revokedAt' | 'expiresAt' | 'connectionId'> & { connectionStatus: string | null },
): 'session_revoked' | 'session_expired' | 'connection_inactive' | null => {
  if (row.revokedAt) return 'session_revoked';
  if (isExpiredDate(row.expiresAt)) return 'session_expired';
  if (row.connectionId && row.connectionStatus !== 'active') return 'connection_inactive';
  return null;
};

/**
 * Resolves an active session by secret through the session cache; rejected lookups are not cached.
 * @throws AppError 401 (`no_session`, `session_revoked`, `session_expired`, or `unauthorized` when connection is inactive).
 * @public
 */
export const requireActiveSession = async (sessionSecret: string): Promise<ResolvedSession> => {
  const secretHash = hashToken(sessionSecret);
  const entry = await loadCachedSession(secretHash, async () => {
    const result = await findSessionBySecret(dbCtx, { secretHash });

    if (!result) throw new AppError(401, 'no_session', 'warn');
    const rejection = sessionRejection({ ...result.session, revokedAt: result.revokedAt, connectionStatus: result.connectionStatus });
    if (rejection === 'connection_inactive') throw new AppError(401, 'unauthorized', 'warn', { meta: { reason: rejection } });
    if (rejection) throw new AppError(401, rejection, 'warn');

    const { session, browserKeyHash, user, systemRole, bindingsVersion, connectionOrganizationId } = result;
    return { session, browserKeyHash, user, hasSystemRole: systemRole === 'admin', bindingsVersion, connectionOrganizationId };
  });

  if (isExpiredDate(entry.session.expiresAt)) throw new AppError(401, 'session_expired', 'warn');
  return entry;
};

const rejectionAsNull = (err: unknown): null => {
  if (err instanceof AppError) return null;
  throw err;
};

// EventSource cannot set headers, allowing the event stream to pass the embedded session secret via query.
const isEventStream = (ctx: Context) => ctx.req.method === 'GET' && ctx.req.path.endsWith('/me/stream');

const embeddedSessionSecret = (ctx: Context) =>
  ctx.req.header(embeddedSessionHeader) ?? (isEventStream(ctx) ? ctx.req.query(embeddedSessionParam) : undefined);

/** Returns whether the request supplies an embedded session header or stream query param. */
export const asksForEmbeddedSession = (ctx: Context) => embeddedSessionSecret(ctx) !== undefined;

/** Resolves an embedded session, requiring both the secret and a matching `embedded-browser-key` cookie. */
const readEmbeddedSession = async (ctx: Context): Promise<ResolvedSession> => {
  const secret = embeddedSessionSecret(ctx);
  const browserKey = getAuthCookie(ctx, 'embedded-browser-key');
  if (!secret || !browserKey) throw new AppError(401, 'embedded_session_missing', 'warn');
  const resolved = await requireActiveSession(secret);
  if (!resolved.browserKeyHash || !safeEqual(resolved.browserKeyHash, hashToken(browserKey)))
    throw new AppError(401, 'embedded_session_missing', 'warn');
  return resolved;
};

/**
 * Resolves either the embedded session or the session cookie without clearing cookies on 401.
 * @throws AppError 401 when missing, unknown, revoked, or expired.
 */
export const resolveSession = async (ctx: Context, { embedded = asksForEmbeddedSession(ctx) }: { embedded?: boolean } = {}) => {
  if (embedded) return readEmbeddedSession(ctx);
  const sessionSecret = getAuthCookie(ctx, 'session');
  if (!sessionSecret) throw new AppError(401, 'unauthorized', 'warn');
  return requireActiveSession(sessionSecret);
};

/** Returns the active session or null on 401; rethrows database or infrastructure errors when unreachable. */
export const findSession = (ctx: Context, opts?: { embedded?: boolean }): Promise<ResolvedSession | null> =>
  resolveSession(ctx, opts).catch(rejectionAsNull);

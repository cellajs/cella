// review:unreviewed

import type { Context } from 'hono';
import { embeddedSessionHeader, embeddedSessionParam } from 'shared/embedded-session';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { loadCachedSession } from '#/middlewares/guard/session-cache';
import { getAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import type { SessionFacts, SessionModel } from '#/modules/auth/core/sessions/sessions-db';
import { findSessionBySecret } from '#/modules/auth/core/sessions/sessions-queries';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';
import { hashToken } from '#/utils/hash-token';
import { isExpiredDate } from '#/utils/is-expired-date';
import { safeEqual } from '#/utils/safe-equal';

/** The base pool: every request reads a session, and so do processes without the API's context. */
const dbCtx = { var: { db: baseDb } };

/** An active session as a request presents it, with its user. */
export interface ResolvedSession {
  session: SessionFacts;
  /** The hash of the browser key an embedded session counts with; null for an ordinary session. */
  browserKeyHash: string | null;
  user: UserWithActorTimes;
  /** Holds the admin system role. The rights also need an allowlisted request address, checked per request. */
  hasSystemRole: boolean;
  /** `actors.bindings_version` at this read: the version the user's cached memberships must match. */
  bindingsVersion: string;
  /** Tenant of the connection the session came through; null without a connection or after its deletion. */
  connectionTenantId: string | null;
}

/** Why a session row no longer backs a request or a stream; null while it is active. */
export const sessionRefusal = (
  row: Pick<SessionModel, 'revokedAt' | 'expiresAt' | 'connectionId'> & { connectionStatus: string | null },
): 'session_revoked' | 'session_expired' | 'connection_inactive' | null => {
  if (row.revokedAt) return 'session_revoked';
  if (isExpiredDate(row.expiresAt)) return 'session_expired';
  if (row.connectionId && row.connectionStatus !== 'active') return 'connection_inactive';
  return null;
};

/**
 * The active session a secret names, read through the session cache by the secret's hash; a refusal is never cached.
 * @throws AppError 401 `no_session` for an unknown secret, `session_revoked` or `session_expired`, and `unauthorized`
 *   (`meta.reason: 'connection_inactive'`) while the session's connection is not active.
 * @public
 */
export const readSession = async (sessionSecret: string): Promise<ResolvedSession> => {
  const secretHash = hashToken(sessionSecret);
  const entry = await loadCachedSession(secretHash, async () => {
    const result = await findSessionBySecret(dbCtx, { secretHash });

    if (!result) throw new AppError(401, 'no_session', 'warn');
    const refusal = sessionRefusal({ ...result.session, revokedAt: result.revokedAt, connectionStatus: result.connectionStatus });
    if (refusal === 'connection_inactive') throw new AppError(401, 'unauthorized', 'warn', { meta: { reason: refusal } });
    if (refusal) throw new AppError(401, refusal, 'warn');

    const { session, browserKeyHash, user, systemRole, bindingsVersion, connectionTenantId } = result;
    return { session, browserKeyHash, user, hasSystemRole: systemRole === 'admin', bindingsVersion, connectionTenantId };
  });

  if (isExpiredDate(entry.session.expiresAt)) throw new AppError(401, 'session_expired', 'warn');
  return entry;
};

const refusalAsNull = (err: unknown): null => {
  if (err instanceof AppError) return null;
  throw err;
};

/** An EventSource sets no header: the event stream alone reads the embedded session secret from its query. */
const isEventStream = (ctx: Context) => ctx.req.method === 'GET' && ctx.req.path.endsWith('/me/stream');

const embeddedSessionSecret = (ctx: Context) =>
  ctx.req.header(embeddedSessionHeader) ?? (isEventStream(ctx) ? ctx.req.query(embeddedSessionParam) : undefined);

/** Whether a request asks for the embedded session: it carries the secret, even an empty one. */
export const asksForEmbeddedSession = (ctx: Context) => embeddedSessionSecret(ctx) !== undefined;

/**
 * Needs both the secret and the browser key cookie: every frame of the app on the platform's page sends the cookie.
 * @throws AppError 401 `embedded_session_missing` without the secret or the cookie and for a key the session did not
 *   record, and as `readSession`.
 */
const readEmbeddedSession = async (ctx: Context): Promise<ResolvedSession> => {
  const secret = embeddedSessionSecret(ctx);
  const browserKey = getAuthCookie(ctx, 'embedded-browser-key');
  if (!secret || !browserKey) throw new AppError(401, 'embedded_session_missing', 'warn');
  const resolved = await readSession(secret);
  if (!resolved.browserKeyHash || !safeEqual(resolved.browserKeyHash, hashToken(browserKey)))
    throw new AppError(401, 'embedded_session_missing', 'warn');
  return resolved;
};

/**
 * The embedded session when the request asks for it, else the session cookie's; a refusal keeps the cookie.
 * @throws AppError 401 without a session, or for an unknown, revoked or expired secret.
 */
export const resolveSession = async (ctx: Context, { embedded = asksForEmbeddedSession(ctx) }: { embedded?: boolean } = {}) => {
  if (embedded) return readEmbeddedSession(ctx);
  const sessionSecret = getAuthCookie(ctx, 'session');
  if (!sessionSecret) throw new AppError(401, 'unauthorized', 'warn');
  return readSession(sessionSecret);
};

/** Null on a refusal; a failed read throws: the database being away never reads as signed out. */
export const findSession = (ctx: Context, opts?: { embedded?: boolean }): Promise<ResolvedSession | null> =>
  resolveSession(ctx, opts).catch(refusalAsNull);

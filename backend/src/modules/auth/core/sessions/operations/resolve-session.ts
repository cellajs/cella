import type { Context } from 'hono';
import { embeddedSessionHeader, embeddedSessionParam } from 'shared/embedded-session';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { loadCachedSession } from '#/middlewares/guard/session-cache';
import { deleteAuthCookie, getAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import type { SessionFacts, SessionModel } from '#/modules/auth/core/sessions/sessions-db';
import { findSessionBySecret } from '#/modules/auth/core/sessions/sessions-queries';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';
import { hashToken } from '#/utils/hash-token';
import { isExpiredDate } from '#/utils/is-expired-date';
import { safeEqual } from '#/utils/safe-equal';

/** The base pool: every request reads a session, and so do processes without the API's context. */
const dbCtx = { var: { db: baseDb } };

/** A live session as a request presents it, with its user. */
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

/** Why a session row no longer backs a request or a stream; null while it is live. */
export const sessionRefusal = (
  row: Pick<SessionModel, 'revokedAt' | 'expiresAt' | 'connectionId'> & { connectionStatus: string | null },
): 'session_revoked' | 'session_expired' | 'connection_inactive' | null => {
  if (row.revokedAt) return 'session_revoked';
  if (isExpiredDate(row.expiresAt)) return 'session_expired';
  if (row.connectionId && row.connectionStatus !== 'active') return 'connection_inactive';
  return null;
};

/**
 * The live session a token names, read through the session cache by the token's hash; a refusal is never cached.
 * @throws AppError 401 `no_session` for an unknown token, `session_revoked` or `session_expired`, and `unauthorized`
 *   (`meta.reason: 'connection_inactive'`) while the session's connection is not active.
 * @public
 */
export const readSession = async (sessionToken: string): Promise<ResolvedSession> => {
  const secretHash = hashToken(sessionToken);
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

/** An EventSource sets no header: the event stream alone reads the embedded session token from its query. */
const isEventStream = (ctx: Context) => ctx.req.method === 'GET' && ctx.req.path.endsWith('/me/stream');

const embeddedSessionToken = (ctx: Context) =>
  ctx.req.header(embeddedSessionHeader) ?? (isEventStream(ctx) ? ctx.req.query(embeddedSessionParam) : undefined);

/** Whether a request asks for the embedded session: it carries the token, even an empty one. */
export const asksForEmbeddedSession = (ctx: Context) => embeddedSessionToken(ctx) !== undefined;

/**
 * Needs both the token and the browser key cookie: every frame of the app on the platform's page sends the cookie.
 * @throws AppError 401 `embedded_session_missing` without the token or the cookie and for a key the session did not
 *   record, and as `readSession`.
 */
const readEmbeddedSession = async (ctx: Context): Promise<ResolvedSession> => {
  const token = embeddedSessionToken(ctx);
  const browserKey = getAuthCookie(ctx, 'embedded-browser-key');
  if (!token || !browserKey) throw new AppError(401, 'embedded_session_missing', 'warn');
  const resolved = await readSession(token);
  if (!resolved.browserKeyHash || !safeEqual(resolved.browserKeyHash, hashToken(browserKey)))
    throw new AppError(401, 'embedded_session_missing', 'warn');
  return resolved;
};

interface ResolveSessionOpts {
  /** A refusal also deletes the session cookie, never the browser key that other frames of the partition use. */
  clearOnError?: boolean;
  embedded?: boolean;
}

/**
 * The embedded session when the request asks for it, else the session cookie's; a failed read keeps that cookie.
 * @throws AppError 401 without a session, or for an unknown, revoked or expired token.
 */
export const resolveSession = async (ctx: Context, { clearOnError = false, embedded = asksForEmbeddedSession(ctx) }: ResolveSessionOpts = {}) => {
  if (embedded) return readEmbeddedSession(ctx);
  try {
    const sessionToken = getAuthCookie(ctx, 'session');
    if (!sessionToken) throw new AppError(401, 'unauthorized', 'warn');
    return await readSession(sessionToken);
  } catch (err) {
    if (clearOnError && err instanceof AppError && err.status === 401) deleteAuthCookie(ctx, 'session');
    throw err;
  }
};

/** Null on a refusal; a failed read throws: the database being away never reads as signed out. */
export const findSession = (ctx: Context, opts?: Pick<ResolveSessionOpts, 'embedded'>): Promise<ResolvedSession | null> =>
  resolveSession(ctx, opts).catch(refusalAsNull);

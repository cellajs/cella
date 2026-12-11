// review status:unreviewed

import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { dropCachedSessions } from '#/middlewares/guard/session-cache';
import { authEvents } from '#/modules/auth/core/auth-events';
import type { SessionKind, SessionModel, SessionRevocationReason } from '#/modules/auth/core/sessions/sessions-db';
import { updateSessionsRevoked } from '#/modules/auth/core/sessions/sessions-queries';
import { deleteProviderSessionsByUser } from '#/modules/oauth-server/oauth-server-queries';
import { log } from '#/utils/logger';

type SessionSelection = { sessionIds: string[] } | { all: true; kind?: SessionKind };

/** These reasons also end the user's OAuth server sessions: no browser keeps answering OAuth clients for the user. */
const leavingReasons = new Set<SessionRevocationReason>(['sign_out', 'other_session', 'mfa_enabled', 'admin_revoke']);

type RevokeSessionsOpts = SessionSelection & {
  userId: string;
  reason: SessionRevocationReason;
  /** Null when the server revokes during a sign-in. */
  by: ActorId | null;
};

/** Call after the commit that ended the sessions; other processes stop serving them within the cache's 10 seconds. */
export const closeSessions = (userId: string, sessionIds: string[] | 'all', reason: SessionRevocationReason | 'user_deleted') => {
  dropCachedSessions(userId);
  if (sessionIds === 'all' || sessionIds.length > 0) authEvents.emit('session.revoked', { userId, sessionIds, reason });
};

/**
 * Ends the user's selected live sessions; a revoked session is never stamped again.
 * In a surrounding transaction, call it last: the sessions close at once, before the stamps commit.
 * @returns The stamped sessions, secret stripped; empty for sessions that had already ended.
 */
export const revokeSessions = async (ctx: DbContext, opts: RevokeSessionsOpts): Promise<SessionModel[]> => {
  const { userId, reason, by } = opts;
  if ('sessionIds' in opts && opts.sessionIds.length === 0) return [];

  const ids = 'sessionIds' in opts ? opts.sessionIds : undefined;
  const kind = 'all' in opts ? opts.kind : undefined;

  const ended = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const stamped = await updateSessionsRevoked(txCtx, { match: { userId, ids, kind }, revokedBy: by, revocationReason: reason });

    if (leavingReasons.has(reason)) await deleteProviderSessionsByUser(txCtx, { userId });
    return stamped;
  });

  const everySession = 'all' in opts && !opts.kind;
  closeSessions(userId, everySession ? 'all' : ended.map((session) => session.id), reason);
  log.info('Sessions revoked', { userId, reason, count: ended.length });

  return ended;
};

/**
 * Ends all live sessions that came through the connection; the users' other sessions and OAuth sessions stay.
 * Call it last in the surrounding transaction, like `revokeSessions`.
 */
export const revokeConnectionSessions = async (ctx: DbContext, { connectionId, by }: { connectionId: string; by: ActorId }) => {
  const ended = await updateSessionsRevoked(ctx, { match: { connectionId }, revokedBy: by, revocationReason: 'admin_revoke' });

  const idsByUser = new Map<string, string[]>();
  for (const { userId, id } of ended) idsByUser.set(userId, [...(idsByUser.get(userId) ?? []), id]);
  for (const [userId, sessionIds] of idsByUser) closeSessions(userId, sessionIds, 'admin_revoke');
  log.info('Sessions revoked', { connectionId, reason: 'admin_revoke', count: ended.length });
};

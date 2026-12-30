// review:unreviewed

import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { dropCachedSessions } from '#/middlewares/guard/session-cache';
import { authEvents } from '#/modules/auth/core/auth-events';
import { clearSignedOutPushSubscriptions } from '#/modules/auth/core/devices/devices-queries';
import type { SessionKind, SessionRevocationReason } from '#/modules/auth/core/sessions/sessions-db';
import { updateSessionsRevoked } from '#/modules/auth/core/sessions/sessions-queries';
import type { ServedSession } from '#/modules/auth/core/sessions/sessions-schema';
import { deleteProviderSessionsByUser } from '#/modules/oauth-server/oauth-server-queries';
import { log } from '#/utils/logger';

/** `except` specifies a session that stays. */
type SessionSelection = { sessionIds: string[] } | { all: true; kind?: SessionKind; except?: string };

/** These reasons also end the user's OAuth server sessions and the pushes: a browser the user left serves no OAuth client and shows no notification. */
const leavingReasons = new Set<SessionRevocationReason>(['sign_out', 'other_session', 'mfa_enabled', 'admin_revoke']);

type RevokeSessionsOpts = SessionSelection & {
  userId: string;
  reason: SessionRevocationReason;
  /** Null when the server revokes during a sign-in. */
  by: ActorId | null;
};

/**
 * Ends the user's selected active sessions; a revoked session is never stamped again.
 * In a surrounding transaction, call it last: the sessions close at once, before the stamps commit.
 * @returns The stamped sessions as a response carries them; empty for sessions that had already ended.
 */
export async function revokeSessions(ctx: DbContext, opts: RevokeSessionsOpts): Promise<ServedSession[]> {
  const { userId, reason, by } = opts;
  if ('sessionIds' in opts && opts.sessionIds.length === 0) return [];

  const ids = 'sessionIds' in opts ? opts.sessionIds : undefined;
  const { kind, except } = 'all' in opts ? opts : {};

  const ended = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const stamped = await updateSessionsRevoked(txCtx, { match: { userId, ids, kind, except }, revokedBy: by, revocationReason: reason });

    if (leavingReasons.has(reason)) {
      await deleteProviderSessionsByUser(txCtx, { userId });
      // A sign-out says nothing about the user's other browsers; every other reason also counts those whose session expired.
      await clearSignedOutPushSubscriptions(txCtx, { userId, sessionIds: reason === 'sign_out' ? ids : undefined });
    }
    return stamped;
  });

  const endsEverySession = 'all' in opts && !opts.kind;
  dropRevokedSessions(userId, endsEverySession ? 'all' : ended.map((session) => session.id), reason);
  log.info('Sessions revoked', { userId, reason, count: ended.length });

  return ended;
}

/**
 * Ends all active sessions that came through the connection; the users' other sessions and OAuth sessions stay.
 * Call it last in the surrounding transaction, like `revokeSessions`.
 */
export async function revokeConnectionSessions(ctx: DbContext, { connectionId, by }: { connectionId: string; by: ActorId }) {
  const ended = await updateSessionsRevoked(ctx, { match: { connectionId }, revokedBy: by, revocationReason: 'admin_revoke' });

  const idsByUser = new Map<string, string[]>();
  for (const { userId, id } of ended) idsByUser.set(userId, [...(idsByUser.get(userId) ?? []), id]);
  for (const [userId, sessionIds] of idsByUser) dropRevokedSessions(userId, sessionIds, 'admin_revoke');
  log.info('Sessions revoked', { connectionId, reason: 'admin_revoke', count: ended.length });
}

/** Call after the commit that ended the sessions; other processes stop serving them within the cache's 10 seconds. */
export function dropRevokedSessions(userId: string, sessionIds: string[] | 'all', reason: SessionRevocationReason | 'user_deleted') {
  dropCachedSessions(userId);
  if (sessionIds === 'all' || sessionIds.length > 0) authEvents.emit('session.revoked', { userId, sessionIds, reason });
}

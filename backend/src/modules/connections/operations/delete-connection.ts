// review:unreviewed

import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { revokeConnectionSessions } from '#/modules/auth/core';
import type { ConnectionKind } from '#/modules/connections/connections-db';
import { deleteConnection, lockConnectionForDelete } from '#/modules/connections/connections-queries';
import { disableConnectionServiceAccount } from '#/modules/service-accounts/service-accounts-queries';
import { deleteConnectionIdentities } from '#/modules/user/identities-queries';
import { log } from '#/utils/logger';

/**
 * Removes a tenant's connection with the SSO identities that came through it, and ends every session it started.
 * Memberships and LTI identities stay, and an LTI connection's service account stays disabled.
 * @throws AppError 404 `not_found`, also for a connection of another kind than `kind`.
 */
export async function deleteConnectionOp(
  ctx: { var: Pick<UserContext['var'], 'db' | 'user'> },
  { id, organizationId, kind }: { id: string; organizationId: string; kind?: ConnectionKind },
) {
  await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    // Lock before any revoke: earlier writes that reference the connection have committed, and later ones wait.
    const connection = await lockConnectionForDelete(txCtx, { id, organizationId });
    if (!connection || (kind && connection.kind !== kind)) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });

    // Before the delete, which clears `connectionId` on sessions and identities.
    await revokeConnectionSessions(txCtx, { connectionId: id, by: ctx.var.user.id });
    await deleteConnectionIdentities(txCtx, { connectionId: id });
    await disableConnectionServiceAccount(txCtx, { connectionId: id, by: ctx.var.user.id });
    await deleteConnection(txCtx, { id, organizationId });
  });

  log.info('Connection deleted', { connectionId: id, organizationId });
}

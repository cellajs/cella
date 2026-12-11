// review status:unreviewed

import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { findGrantByUser } from '#/modules/oauth-server/oauth-server-queries';
import { revokeGrant } from '#/modules/oauth-server/revoke-grant';
import { log } from '#/utils/logger';

/** Revokes the connected app's consent and its tokens, which stop in every process at once; the client must ask for consent again. */
export async function revokeConnectedAppOp(ctx: UserContext, connectedAppId: string) {
  const connectedApp = await findGrantByUser(ctx, { grantId: connectedAppId, userId: ctx.var.user.id });
  if (!connectedApp) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connectedApp' } });
  await revokeGrant(ctx, { grantId: connectedAppId });
  log.info('Connected app revoked', { connectedAppId, userId: ctx.var.user.id });
}

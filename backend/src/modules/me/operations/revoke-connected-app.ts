import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { findGrantByUser } from '#/modules/oauth-server/oauth-server-queries';
import { revokeGrant } from '#/modules/oauth-server/revoke-grant';
import { log } from '#/utils/logger';

/** Deletes the Grant and its tokens, which stop in every process at once; the client must ask for consent again. */
export async function revokeConnectedAppOp(ctx: UserContext, grantId: string) {
  const grant = await findGrantByUser(ctx, { grantId, userId: ctx.var.user.id });
  if (!grant) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connectedApp' } });
  await revokeGrant(ctx, { grantId });
  log.info('Connected app revoked', { grantId, userId: ctx.var.user.id });
}

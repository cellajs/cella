// review:unreviewed

import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { findGrantByUser } from '#/modules/oauth-server/oauth-server-queries';
import { revokeGrant } from '#/modules/oauth-server/revoke-grant';
import { log } from '#/utils/logger';

/** Revokes the authorized app's consent and its tokens, which stop in every process at once; the client must ask for consent again. */
export async function deleteAuthorizedAppOp(ctx: UserContext, authorizedAppId: string) {
  const authorizedApp = await findGrantByUser(ctx, { grantId: authorizedAppId, userId: ctx.var.user.id });
  if (!authorizedApp) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'authorizedApp' } });
  await revokeGrant(ctx, { grantId: authorizedAppId });
  log.info('Authorized app revoked', { authorizedAppId, userId: ctx.var.user.id });
}

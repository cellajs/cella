// review:unreviewed

import { pageHiddenHeader } from 'shared/api-constants';
import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { getAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { createEmbeddedSession } from '#/modules/auth/core/sessions/operations/create-session';
import { spendHandoffToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { findConnectionById } from '#/modules/connections/connections-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';
import { findUserById } from '#/modules/user/user-queries';
import { hashToken } from '#/utils/hash-token';

const dbCtx = { var: { db: baseDb } };

/**
 * Redeems a launch's `lti-handoff` token for an embedded session, once and only with the browser key it was bound to.
 * @throws AppError 401 `lti-handoff_not_found` without the browser key, for a spent, foreign or orphaned hand-over,
 *   or while the connection does not serve; 401 `lti-handoff_expired`; 403 `system_access_forbidden` like any sign-in.
 */
export async function redeemLtiHandoffOp(ctx: RequestContext, code: string): Promise<string> {
  const browserKey = getAuthCookie(ctx, 'embedded-browser-key');
  if (!browserKey) throw new AppError(401, 'lti-handoff_not_found', 'warn');
  const handoff = await spendHandoffToken(dbCtx, { kind: 'lti-handoff', rawToken: code, browserKeyHash: hashToken(browserKey) });
  const [connection, user] = await Promise.all([
    handoff.connectionId ? findConnectionById(dbCtx, { id: handoff.connectionId }) : undefined,
    handoff.userId ? findUserById(dbCtx, { id: handoff.userId }) : undefined,
  ]);
  if (!connection || !(await connectionServes(connection)) || !user)
    throw new AppError(401, 'lti-handoff_not_found', 'warn', { meta: { tokenId: handoff.id } });
  // The page says whether the person has opened it: a sign-in ahead of that is recorded as one.
  return createEmbeddedSession(ctx, user, { connectionId: connection.id, browserKey, preload: !!ctx.req.header(pageHiddenHeader) });
}

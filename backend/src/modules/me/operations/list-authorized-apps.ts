// review:unreviewed

import { isRecord } from 'shared/utils/as-record';
import type { UserContext } from '#/core/context';
import type { AuthorizedApp } from '#/modules/me/me-schema';
import { findGrantsByUser } from '#/modules/oauth-server/oauth-server-queries';

/** The user's consents as authorized apps, each named by its registered client or, for an MCP client, its CIMD URL. */
export async function listAuthorizedAppsOp(ctx: UserContext): Promise<AuthorizedApp[]> {
  const rows = await findGrantsByUser(ctx, { userId: ctx.var.user.id });
  return rows.map(({ row, clientName }) => {
    const clientId = typeof row.payload.clientId === 'string' ? row.payload.clientId : '';
    const resources = isRecord(row.payload.resources) ? row.payload.resources : {};
    return {
      id: row.id,
      clientId,
      clientName: clientName ?? clientId,
      scopes: [...new Set(Object.values(resources).flatMap((scope) => (typeof scope === 'string' ? scope.split(' ') : [])))].filter(Boolean),
      resources: Object.keys(resources),
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    };
  });
}

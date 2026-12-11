// review status:unreviewed

import type { UserContext } from '#/core/context';
import type { ConnectedApp } from '#/modules/me/me-schema';
import { findGrantsByUser } from '#/modules/oauth-server/oauth-server-queries';

/** The user's consents as connected apps, each named by its registered client or, for an MCP client, its CIMD URL. */
export async function getConnectedAppsOp(ctx: UserContext): Promise<ConnectedApp[]> {
  const rows = await findGrantsByUser(ctx, { userId: ctx.var.user.id });
  return rows.map(({ row, clientName }) => {
    const payload = row.payload as { clientId?: string; resources?: Record<string, string> };
    const resources = payload.resources ?? {};
    return {
      id: row.id,
      clientId: payload.clientId ?? '',
      clientName: clientName ?? payload.clientId ?? '',
      scopes: [...new Set(Object.values(resources).flatMap((scope) => scope.split(' ')))].filter(Boolean),
      resources: Object.keys(resources),
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    };
  });
}

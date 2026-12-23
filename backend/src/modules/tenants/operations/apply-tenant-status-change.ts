// review:unreviewed

import type { DbContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { closeOrganizationStreams } from '#/modules/entities/helpers/session-streams';
import { bumpTenantBindingsVersions } from '#/modules/memberships/memberships-queries';

/** Propagates a committed tenant status change: invalidates cached state and forces client streams to reconnect. */
export async function applyTenantStatusChange(ctx: DbContext, organizationId: string): Promise<void> {
  invalidateCache.tenant(organizationId);
  for (const userId of await bumpTenantBindingsVersions(ctx, { organizationId })) invalidateCache.user(userId);
  await closeOrganizationStreams([organizationId]);
}

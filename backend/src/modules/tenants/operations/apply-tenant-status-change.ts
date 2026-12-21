// review:unreviewed

import type { DbContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { closeOrganizationStreams } from '#/modules/entities/helpers/session-streams';
import { bumpTenantBindingsVersions } from '#/modules/memberships/memberships-queries';
import { findOrganizationByTenant } from '#/modules/organization/organization-queries';

/** Propagates a committed tenant status change: invalidates cached state and forces client streams to reconnect. */
export async function applyTenantStatusChange(ctx: DbContext, tenantId: string): Promise<void> {
  invalidateCache.tenant(tenantId);
  for (const userId of await bumpTenantBindingsVersions(ctx, { tenantId })) invalidateCache.user(userId);
  const organization = await findOrganizationByTenant(ctx, { tenantId });
  if (organization) await closeOrganizationStreams([organization.id]);
}

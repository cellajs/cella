// review status:unreviewed

import type { DbContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { closeOrganizationStreams } from '#/modules/entities/helpers/session-streams';
import { bumpTenantBindingsVersions } from '#/modules/memberships/memberships-queries';
import { findOrganizationByTenant } from '#/modules/organization/organization-queries';

/**
 * Applies a tenant's status change beyond its row, after the commit; a deleted tenant's memberships count for no one.
 * No membership write announces the change: each client reconnects and drops or restores the organization.
 */
export async function applyTenantStatusChange(ctx: DbContext, tenantId: string): Promise<void> {
  invalidateCache.tenant(tenantId);
  for (const userId of await bumpTenantBindingsVersions(ctx, { tenantId })) invalidateCache.user(userId);
  const organization = await findOrganizationByTenant(ctx, { tenantId });
  if (organization) await closeOrganizationStreams([organization.id]);
}

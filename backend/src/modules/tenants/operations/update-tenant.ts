// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { closeOrganizationStreams } from '#/modules/entities/helpers/session-streams';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { normalizeRestrictions } from '#/modules/tenants/tenant-restrictions';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { findStoredRestrictions, findTenant, updateTenant } from '#/modules/tenants/tenants-queries';
import type { updateTenantBodySchema } from '#/modules/tenants/tenants-schema';
import { log } from '#/utils/logger';
import { applyMergePatch } from '#/utils/merge-patch';

/**
 * Updates a tenant's status, end, sign-in methods or restrictions.
 * @throws AppError 404 `not_found` for an unknown tenant.
 */
export async function updateTenantOp(ctx: UserContext, organizationId: string, updates: z.infer<typeof updateTenantBodySchema>) {
  const { restrictions: restrictionsUpdate, ...otherUpdates } = updates;

  const { existing, updated, statusChanged, policyChanged } = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    // Locked: the restrictions merge starts from this row, which no other write may change before the update.
    const existing = await findTenant(txCtx, { where: eq(tenantsTable.id, organizationId), forUpdate: true });
    if (!existing) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'tenant' } });

    const statusChanged = otherUpdates.status !== undefined && otherUpdates.status !== existing.status;
    // Compare as sets because duplicate entries can produce fewer distinct methods at the same length.
    const sent = new Set(otherUpdates.authMethods);
    const stored = new Set(existing.authMethods);
    const policyChanged = !!otherUpdates.authMethods && (sent.size !== stored.size || [...sent].some((method) => !stored.has(method)));
    // Merge onto the stored patch; omitted fields stay absent and continue inheriting config defaults.
    const restrictions = restrictionsUpdate && applyMergePatch(await findStoredRestrictions(txCtx, { id: organizationId }), restrictionsUpdate);
    const values = { ...otherUpdates, ...(restrictions && { restrictions }) };
    const updated = await updateTenant(txCtx, { id: organizationId, values, by: ctx.var.actor.id });
    if (!updated) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'tenant' } });
    return { existing, updated, statusChanged, policyChanged };
  });

  invalidateCache.tenant(organizationId);
  if (statusChanged) await applyTenantStatusChange(ctx, organizationId);
  // A stream registered under the old policy reconnects under the new one.
  else if (policyChanged) await closeOrganizationStreams([organizationId], 'admission_changed');

  log.info('Tenant updated', { organizationId, updates });

  // Preserve existing organization relation which the update query does not return.
  return withActorRef(ctx, { ...existing, ...updated, restrictions: normalizeRestrictions(updated.restrictions) });
}

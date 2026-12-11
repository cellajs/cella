// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { closeOrganizationStreams } from '#/modules/entities/helpers/session-streams';
import { findOrganizationByTenant } from '#/modules/organization/organization-queries';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { normalizeRestrictions } from '#/modules/tenants/tenant-restrictions';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { findStoredRestrictions, findTenant, updateTenant } from '#/modules/tenants/tenants-queries';
import type { updateTenantBodySchema } from '#/modules/tenants/tenants-schema';
import { log } from '#/utils/logger';
import { applyMergePatch } from '#/utils/merge-patch';

type UpdateTenantInput = z.infer<typeof updateTenantBodySchema>;

/**
 * Updates a tenant's status, end, sign-in policy or restrictions.
 * @throws AppError 404 `not_found` for an unknown tenant.
 */
export async function updateTenantOp(ctx: UserContext, tenantId: string, updates: UpdateTenantInput) {
  const { restrictions: restrictionsUpdate, ...otherUpdates } = updates;

  const { existing, updated, statusChanged, policyChanged } = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    // Locked: the restrictions merge starts from this row, which no other write may change before the update.
    const existing = await findTenant(txCtx, { where: eq(tenantsTable.id, tenantId), forUpdate: true });
    if (!existing) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'tenant' } });

    const statusChanged = otherUpdates.status !== undefined && otherUpdates.status !== existing.status;
    // Compared as sets: a list sent with a duplicate may name fewer methods at the same length.
    const sent = new Set(otherUpdates.authMethods);
    const stored = new Set(existing.authMethods);
    const policyChanged = !!otherUpdates.authMethods && (sent.size !== stored.size || [...sent].some((method) => !stored.has(method)));
    // Merged onto the stored patch: a field the update leaves out stays absent and keeps following the config.
    const restrictions = restrictionsUpdate && applyMergePatch(await findStoredRestrictions(txCtx, { id: tenantId }), restrictionsUpdate);
    const values = { ...otherUpdates, ...(restrictions && { restrictions }) };
    const updated = await updateTenant(txCtx, { id: tenantId, values, by: ctx.var.actor.id });
    if (!updated) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'tenant' } });
    return { existing, updated, statusChanged, policyChanged };
  });

  invalidateCache.tenant(tenantId);
  if (statusChanged) await applyTenantStatusChange(ctx, tenantId);
  else if (policyChanged) {
    // A stream registered under the old policy reconnects under the new one.
    const organization = await findOrganizationByTenant(ctx, { tenantId });
    if (organization) await closeOrganizationStreams([organization.id], 'admission_changed');
  }

  log.info('Tenant updated', { tenantId, updates });

  // An update leaves the tenant's organization as it was.
  return withActorRef(ctx, { ...existing, ...updated, restrictions: normalizeRestrictions(updated.restrictions) });
}

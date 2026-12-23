// review:unreviewed

import { isUuid } from 'shared/utils/entity-id';
import { findTenantById } from '#/db/prepared';
import { loadCachedTenant } from '#/middlewares/guard/tenant-cache';
import { normalizeRestrictions } from '#/modules/tenants/tenant-restrictions';
import type { TenantModel } from '#/modules/tenants/tenants-db';

/** The tenant row with normalized restrictions, cached; undefined when unknown, and for an id that is no UUID without a query. */
export async function loadTenant(organizationId: string): Promise<TenantModel | undefined> {
  // The id column is a uuid: any other shape would fail the query, where a caller expects an unknown tenant.
  if (!isUuid(organizationId)) return undefined;
  return loadCachedTenant(organizationId, async () => {
    const [row] = await findTenantById.execute({ id: organizationId });
    return row && { ...row, restrictions: normalizeRestrictions(row.restrictions) };
  });
}

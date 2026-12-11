// review status:unreviewed

import { TTLCache } from '#/lib/ttl-cache';
import type { TenantModel } from '#/modules/tenants/tenants-db';

const tenantCache = new TTLCache<TenantModel>({ maxSize: 1000, defaultTtl: 10_000 });

/**
 * The cached tenant row, or else the row `read` resolves.
 * @returns The row, or undefined for an unknown tenant, which is never cached.
 */
export const loadCachedTenant = (tenantId: string, read: () => Promise<TenantModel | undefined>): Promise<TenantModel | undefined> =>
  tenantCache.load(tenantId, read);

/** Seeds a tenant row so a test's guard needs no database. */
export const setTenantCache = (tenantId: string, tenant: TenantModel): void => tenantCache.set(tenantId, tenant);

/** After a write to the tenant's row. */
export const dropCachedTenant = (tenantId: string): void => {
  tenantCache.delete(tenantId);
};

/** Drops every entry, standing in for the TTL passing in a test. */
export const clearTenantCache = (): void => tenantCache.clear();

// review status:unreviewed

import { TTLCache } from '#/lib/ttl-cache';
import type { OrganizationModel } from '#/modules/organization/organization-db';

const cacheKey = (tenantId: string, organizationId: string) => `${tenantId}:${organizationId}`;

const organizationCache = new TTLCache<OrganizationModel>({ maxSize: 5000, defaultTtl: 60_000 });

/**
 * The cached organization row, or else the row `read` resolves; an unknown organization is never cached.
 * @param organizationId - Lowercased, matching the stored id.
 * @param read - Reads the row within `tenantId`.
 */
export const loadCachedOrganization = (
  tenantId: string,
  organizationId: string,
  read: () => Promise<OrganizationModel | undefined>,
): Promise<OrganizationModel | undefined> => organizationCache.load(cacheKey(tenantId, organizationId), read);

/** Seeds an entry, for a test that runs the guard without a database. */
export const setOrgCache = (tenantId: string, organizationId: string, organization: OrganizationModel): void => {
  organizationCache.set(cacheKey(tenantId, organizationId), organization);
};

/** After a write to the organization's row. */
export const dropCachedOrganization = (tenantId: string, organizationId: string): void => {
  organizationCache.delete(cacheKey(tenantId, organizationId));
};

/** After a write to the tenant: every organization cached under it. */
export const dropCachedOrganizations = (tenantId: string): void => {
  organizationCache.invalidateByPrefix(`${tenantId}:`);
};

/** Drops every entry, for a test to stand in for the TTL passing. */
export const clearOrgCache = (): void => organizationCache.clear();

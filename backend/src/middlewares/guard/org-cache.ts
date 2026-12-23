// review:unreviewed

import { TTLCache } from '#/lib/ttl-cache';
import type { OrganizationModel } from '#/modules/organization/organization-db';

const organizationCache = new TTLCache<OrganizationModel>({ maxEntries: 5000, defaultTtlMs: 60_000 });

/**
 * The cached organization row, or else the row `read` resolves; an unknown organization is never cached.
 * @param organizationId - Lowercased, matching the stored id.
 */
export const loadCachedOrganization = (
  organizationId: string,
  read: () => Promise<OrganizationModel | undefined>,
): Promise<OrganizationModel | undefined> => organizationCache.load(organizationId, read);

/** Seeds an entry, for a test that runs the guard without a database. */
export const setOrgCache = (organizationId: string, organization: OrganizationModel): void => {
  organizationCache.set(organizationId, organization);
};

/** After a write to the organization's row or its tenant's. */
export const dropCachedOrganization = (organizationId: string): void => {
  organizationCache.delete(organizationId);
};

/** Drops every entry, for a test to stand in for the TTL passing. */
export const clearOrgCache = (): void => organizationCache.clear();

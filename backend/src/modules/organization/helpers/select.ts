import { appConfig, type OrganizationFlags, type OrganizationSetupConfig } from 'shared';

/** Merges config-declared defaults under the stored sparse bag, so a flag added to `defaultOrganizationFlags` later needs no backfill. */
const withOrganizationFlagDefaults = <T extends { organizationFlags: Partial<OrganizationFlags> }>(
  organization: T,
): T & { organizationFlags: OrganizationFlags } => ({
  ...organization,
  organizationFlags: { ...appConfig.defaultOrganizationFlags, ...organization.organizationFlags },
});

/**
 * Merges config-declared defaults under the stored sparse bag, so widening `defaultSetupConfig` later needs no backfill.
 * @public
 */
export const withSetupConfigDefaults = <T extends { setupConfig: Partial<OrganizationSetupConfig> }>(
  organization: T,
): T & { setupConfig: OrganizationSetupConfig } => ({
  ...organization,
  setupConfig: { ...appConfig.defaultSetupConfig, ...organization.setupConfig },
});

/** Merges both organizationFlags and setupConfig config defaults under an organization row's stored bags. */
export const withOrganizationDefaults = <T extends { organizationFlags: Partial<OrganizationFlags>; setupConfig: Partial<OrganizationSetupConfig> }>(
  organization: T,
): T & { organizationFlags: OrganizationFlags; setupConfig: OrganizationSetupConfig } =>
  withSetupConfigDefaults(withOrganizationFlagDefaults(organization));

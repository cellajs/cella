// review status:unreviewed

import { appConfig, type OrganizationFlags, type OrganizationSetupConfig } from 'shared';

const withOrganizationFlagDefaults = <T extends { organizationFlags: Partial<OrganizationFlags> }>(
  organization: T,
): T & { organizationFlags: OrganizationFlags } => ({
  ...organization,
  organizationFlags: { ...appConfig.defaultOrganizationFlags, ...organization.organizationFlags },
});

/**
 * Merges `appConfig.defaultSetupConfig` under the stored sparse setup config.
 * @public
 */
export const withSetupConfigDefaults = <T extends { setupConfig: Partial<OrganizationSetupConfig> }>(
  organization: T,
): T & { setupConfig: OrganizationSetupConfig } => ({
  ...organization,
  setupConfig: { ...appConfig.defaultSetupConfig, ...organization.setupConfig },
});

/** Merges config defaults under an organization row's sparse flags and setup config: a new key needs no backfill. */
export const withOrganizationDefaults = <T extends { organizationFlags: Partial<OrganizationFlags>; setupConfig: Partial<OrganizationSetupConfig> }>(
  organization: T,
): T & { organizationFlags: OrganizationFlags; setupConfig: OrganizationSetupConfig } =>
  withSetupConfigDefaults(withOrganizationFlagDefaults(organization));

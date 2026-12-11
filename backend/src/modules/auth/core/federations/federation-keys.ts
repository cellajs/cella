// review status:unreviewed

import { appConfig, type FederationKey } from 'shared';

/** The keys of `appConfig.federations` in config order, read at load (after the test setup adds its own). */
export const federationKeys = Object.keys(appConfig.federations) as FederationKey[];

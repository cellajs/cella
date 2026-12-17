// review:unreviewed

import { appConfig } from 'shared';
import { objectKeys } from 'shared/utils/object-keys';

/** The keys of `appConfig.federations` in config order, read at boot (after the test setup adds its own). */
export const federationKeys = objectKeys(appConfig.federations);

// review:reviewed by:flipvanhaaren (2026-12-12, 032d4ee4)

import type { ProductEntityType } from '../types.ts';
import { appConfig } from './config-builder/app-config.ts';
import type { BaseAuthMethods, FeaturesConfig } from './config-builder/types.ts';

/** Config switch specified by a route's `xEnabledBy`; the API rejects the route while the switch is off. */
export type ConfigSwitch =
  | { service: keyof typeof appConfig.services }
  | { feature: keyof FeaturesConfig }
  | { product: ProductEntityType }
  | { authMethod: BaseAuthMethods };

/** Whether a sign-in method is on; `enabledAuthMethods.includes` fails to typecheck for a method an app omits. */
export const isAuthMethodEnabled = (method: BaseAuthMethods): boolean => appConfig.enabledAuthMethods.some((enabled) => enabled === method);

/** Whether a switch is on in this app's config, read per call: tests change the config at runtime. */
export const isSwitchOn = (on: ConfigSwitch): boolean => {
  if ('service' in on) return appConfig.services[on.service].enabled;
  if ('feature' in on) return appConfig.has[on.feature];
  if ('product' in on) return !appConfig.switchedOffProductTypes.some((type) => type === on.product);
  return isAuthMethodEnabled(on.authMethod);
};

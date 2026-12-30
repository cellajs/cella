// review:reviewed by:flipvanhaaren (2026-12-12, 032d4ee4)

import type { ProductEntityType } from '../types.ts';
import { appConfig } from './config-builder/app-config.ts';
import type { BaseAuthMethods, FeaturesConfig } from './config-builder/types.ts';

/** Config switch specified by a route's `xEnabledBy`; the API rejects the route while the switch is off. */
export type ConfigSwitch =
  { service: keyof typeof appConfig.services } | { feature: keyof FeaturesConfig } | { product: ProductEntityType } | { authMethod: BaseAuthMethods };

/** Whether a sign-in method is on; `enabledAuthMethods.includes` fails to typecheck for a method an app omits. */
export const isAuthMethodEnabled = (method: BaseAuthMethods): boolean => appConfig.enabledAuthMethods.some((enabled) => enabled === method);

/** Whether every switch in `on` is on in this app's config, read per call: tests change the config at runtime. A route in a module with a switch holds two. */
export function isSwitchOn(on: ConfigSwitch): boolean {
  if ('service' in on && !appConfig.services[on.service].enabled) return false;
  if ('feature' in on && !appConfig.has[on.feature]) return false;
  if ('product' in on && appConfig.switchedOffProductTypes.some((type) => type === on.product)) return false;
  return !('authMethod' in on) || isAuthMethodEnabled(on.authMethod);
}

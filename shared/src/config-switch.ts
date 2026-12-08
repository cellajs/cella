import type { ProductEntityType } from '../types.ts';
import { appConfig } from './config-builder/app-config.ts';
import type { BaseAuthStrategies, BaseOAuthProviders, HasFlagsConfig } from './config-builder/types.ts';

/** A config switch a route names in `xEnabledBy`: the API refuses the route while the switch is off. */
export type ConfigSwitch =
  | { service: keyof typeof appConfig.services }
  | { feature: keyof HasFlagsConfig }
  | { product: ProductEntityType }
  | { strategy: BaseAuthStrategies; provider?: never }
  | { strategy: 'oauth'; provider: BaseOAuthProviders };

/** Whether a sign-in method is on; `enabledAuthStrategies.includes` fails to typecheck for a method an app omits. */
export const isStrategyEnabled = (strategy: BaseAuthStrategies): boolean => appConfig.enabledAuthStrategies.some((enabled) => enabled === strategy);

/** Whether a switch is on in this app's config, read per call: tests change the config at runtime. */
export const isSwitchOn = (on: ConfigSwitch): boolean => {
  if ('service' in on) return appConfig.services[on.service].enabled;
  if ('feature' in on) return appConfig.has[on.feature];
  if ('product' in on) return !appConfig.switchedOffProductTypes.some((type) => type === on.product);
  if (!isStrategyEnabled(on.strategy)) return false;
  const { provider } = on;
  return !provider || appConfig.enabledOAuthProviders.some((enabled) => enabled === provider);
};

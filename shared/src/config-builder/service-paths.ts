// review:flipvanhaaren status:reviewed (2026-12-12, 770a6eb8)

import { config } from '../../config/config.default.ts';
import { type AppServiceConfig, templateServices } from './types.ts';

type AppBackendServices = Omit<typeof config.services, (typeof templateServices)[number]>;

/** Each service of `S` that declares a `path`, to that path. */
type PathsOf<S> = { [K in keyof S as S[K] extends { path: string } ? K : never]: Extract<S[K], { path: string }>['path'] };

const templateServiceNames: readonly string[] = templateServices;

/**
 * The app's own services, by the `SERVICE` value that runs each: the default config's `services` entries the template
 * does not run. A leaf beside the default config: the secrets table reads it before any env is parsed.
 */
// Cast: `Object.fromEntries` types the keys of this map as string.
export const appBackendServices = Object.fromEntries(
  Object.entries(config.services).filter(([name]) => !templateServiceNames.includes(name)),
) as AppBackendServices;

// Cast: `Object.fromEntries` types the keys of this map as string.
const pathsOf = <S extends Record<string, AppServiceConfig>>(services: S) =>
  Object.fromEntries(Object.entries<AppServiceConfig>(services).flatMap(([name, { path }]) => (path ? [[name, path]] : []))) as PathsOf<S>;

/** Each app backend service's path by its name, for the services that declare a `path`. */
export const appBackendServicePaths = pathsOf(appBackendServices);

/** Each service's `path` under the app origin: one origin keeps cookies first-party and the CSP at 'self'. */
export const servicePaths = pathsOf(config.services);

/** The auth module's mount under the API, where sign-in flows and federation callbacks land. */
export const authPath = `${servicePaths.backend}/auth` as const;

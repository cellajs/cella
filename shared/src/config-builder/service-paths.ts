// review:reviewed by:flipvanhaaren (2026-12-12, 770a6eb8)

import { config } from '../../config/config.default.ts';
import { type AppServiceConfig, templateServices } from './types.ts';

type Services = typeof config.services;

/** Each service of `S` that declares a `path`, to that path. */
type PathsOf<S> = { [K in keyof S as S[K] extends { path: string } ? K : never]: S[K] extends { path: infer P } ? P : never };

const templateServiceNames: readonly string[] = templateServices;

/** App-owned services keyed by `SERVICE`; kept beside `config.default.ts` for reading by the secrets table before env parsing. */
// Cast: `Object.fromEntries` types the keys of this map as string.
export const appBackendServices = Object.fromEntries(
  Object.entries(config.services).filter(([name]) => !templateServiceNames.includes(name)),
) as Omit<Services, (typeof templateServices)[number]>;

/** Each service's `path` under the app origin: one origin keeps cookies first-party and the CSP at 'self'. */
// Cast: `Object.fromEntries` types the keys of this map as string.
export const servicePaths = Object.fromEntries(
  Object.entries<AppServiceConfig>(config.services).flatMap(([name, { path }]) => (path ? [[name, path]] : [])),
) as PathsOf<Services>;

/** Auth module mount path under the API for sign-in flows and federation callbacks. */
export const authPath = `${servicePaths.backend}/auth` as const;

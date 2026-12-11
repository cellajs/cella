// review status:unreviewed

import { appBackendServices } from './backend-services.app.ts';
import type { AppBackendService } from './types.ts';

type AppBackendServices = typeof appBackendServices;
/** Each app backend service with a `path`, to that path; `Object.fromEntries` types the keys of this map as string. */
type AppBackendServicePaths = {
  [K in keyof AppBackendServices as AppBackendServices[K] extends { path: string } ? K : never]: Extract<
    AppBackendServices[K],
    { path: string }
  >['path'];
};

/** Each app backend service's path by its name, for the services that declare a `path`. */
export const appBackendServicePaths = Object.fromEntries(
  Object.entries<AppBackendService>(appBackendServices).flatMap(([name, { path }]) => (path ? [[name, path]] : [])),
) as AppBackendServicePaths;

/** Each service's path under the app origin: one origin keeps cookies first-party and the CSP at 'self'. */
export const servicePaths = {
  ...appBackendServicePaths,
  backend: '/api',
  yjs: '/yjs',
  mcp: '/mcp',
  oauth: '/oauth',
} as const;

/** The auth module's mount under the API, where sign-in flows and provider callbacks land. */
export const authPath = `${servicePaths.backend}/auth` as const;

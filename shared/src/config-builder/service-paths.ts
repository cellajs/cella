import type { AppWorker } from './types.ts';
import { appWorkers } from './workers.app.ts';

type AppWorkers = typeof appWorkers;
/** Each app worker with a `path`, to that path: what `Object.fromEntries` below builds, keyed by string in its own type. */
type AppWorkerPaths = {
  [K in keyof AppWorkers as AppWorkers[K] extends { path: string } ? K : never]: Extract<AppWorkers[K], { path: string }>['path'];
};

/** The path of each app worker that serves under one (`appWorkers`), by its name. */
export const appWorkerPaths = Object.fromEntries(
  Object.entries<AppWorker>(appWorkers).flatMap(([name, { path }]) => (path ? [[name, path]] : [])),
) as AppWorkerPaths;

/**
 * The path each service serves under the app origin. The Vite dev server proxies them to the service ports, the load
 * balancer routes them by path prefix, and each service mounts itself at its own: one origin keeps cookies first-party
 * and the CSP at 'self'. The builder derives every service URL from `origin` and this map.
 */
export const servicePaths = {
  ...appWorkerPaths,
  backend: '/api',
  yjs: '/yjs',
  mcp: '/mcp',
  oauth: '/oauth',
} as const;

/** The auth module's mount under the API, where sign-in flows and provider callbacks land. */
export const authPath = `${servicePaths.backend}/auth` as const;

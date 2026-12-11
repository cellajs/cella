// review status:unreviewed

import type { AppBackendService } from './types.ts';

/**
 * The app's own services of the backend's bundle (pinned; apps list theirs), by the `SERVICE` value that runs each: a
 * name no template service takes, with a `services` entry of that name in the config and a backend module's `service`.
 * A leaf: the service worker reads it.
 */
export const appBackendServices = {} as const satisfies Record<string, AppBackendService>;

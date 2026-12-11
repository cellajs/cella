// review status:unreviewed

import type { DeepPartial } from '../src/config-builder/types.ts';
import { config } from './config.default.ts';
import { development } from './config.development.ts';

/** The development stack under a name of its own, with every service on so the suite covers each. Never a secret here. */
export const test = {
  ...development,
  name: `${config.name} TEST`,
  slug: `${config.slug}-test`,
  services: { ...development.services, yjs: { enabled: true } },
  // The suite runs against every template product, also one the app switches off for people.
  switchedOffProductTypes: [],
  // A test request reaches the app without a socket and sends `X-Forwarded-For` as the load balancer would.
  trustedProxyHops: 1,
} satisfies DeepPartial<typeof config>;

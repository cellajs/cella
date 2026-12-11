// review status:unreviewed

import type { DeepPartial } from '../src/config-builder/types.ts';
import type { config } from './config.default.ts';

export const production = {
  singleVM: true,
  // The load balancer, the one way to the machines, appends its peer.
  trustedProxyHops: 1,
} satisfies DeepPartial<typeof config>;

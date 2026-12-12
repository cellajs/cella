// review:flipvanhaaren status:reviewed (2026-12-12, ed23700c)

import type { DeepPartial } from '../src/config-builder/types.ts';
import { config } from './config.default.ts';
import { development } from './config.development.ts';

export const test = {
  ...development,
  name: `${config.name} TEST`,
  slug: `${config.slug}-test`,
  services: { ...development.services, yjs: { enabled: true } },
  switchedOffProductTypes: [],
  trustedProxyHops: 1,
} satisfies DeepPartial<typeof config>;

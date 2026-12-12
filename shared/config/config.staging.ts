// review:flipvanhaaren status:reviewed (2026-12-12, d484ebb4)

import type { DeepPartial } from '../src/config-builder/types.ts';
import { config } from './config.default.ts';

export const staging = {
  name: `${config.name} STAGING`,
  slug: `${config.slug}-staging`,

  origin: `https://staging.${config.domain}`,

  services: { oauth: { enabled: false } },

  singleVM: true,
  trustedProxyHops: 1,
} satisfies DeepPartial<typeof config>;

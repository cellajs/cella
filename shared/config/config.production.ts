// review:flipvanhaaren status:reviewed (2026-12-12, fc486ec5)

import type { DeepPartial } from '../src/config-builder/types.ts';
import type { config } from './config.default.ts';

export const production = {
  singleVM: true,
  trustedProxyHops: 1,
} satisfies DeepPartial<typeof config>;

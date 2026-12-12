// review:flipvanhaaren status:reviewed (2026-12-12, d85c31a9)

import type { DeepPartial } from '../src/config-builder/types.ts';
import { config } from './config.default.ts';

export const tunnel = {
  name: `${config.name} TUNNEL`,
  slug: `${config.slug}-tunnel`,

  domain: '',
  // keeps cookies first-party, so no SameSite=None is needed.
  origin: `https://${config.slug}.ngrok.dev`,
} satisfies DeepPartial<typeof config>;

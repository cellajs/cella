// review:reviewed by:flipvanhaaren (2026-12-12, d85c31a9)

import type { DeepPartial } from '../src/config-builder/types.ts';
import { config } from './config.default.ts';

export const tunnel = {
  name: `${config.name} TUNNEL`,
  slug: `${config.slug}-tunnel`,

  domain: '',
  // Same-origin tunnel keeps cookies first-party without SameSite=None.
  origin: `https://${config.slug}.ngrok.dev`,
} satisfies DeepPartial<typeof config>;

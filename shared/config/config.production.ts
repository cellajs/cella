// review:reviewed by:flipvanhaaren (2026-12-12, fc486ec5)

import type { DeepPartial } from '../src/config-builder/types.ts';
import type { config } from './config.default.ts';

export const production = {
  singleVM: true,
  trustedProxyHops: 1,
  // Export stays off until the `otlp-headers` runtime secret holds the project's key.
  monitoring: { otlpEndpoint: 'https://www.tracy.eu/ingest/otlp' },
} satisfies DeepPartial<typeof config>;

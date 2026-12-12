// review:flipvanhaaren status:reviewed (2026-12-12, 1b38b53b)

import type { UserConfig } from '@hey-api/openapi-ts';
import { defineConfig } from '@hey-api/openapi-ts';
import { defineConfig as tsdocPlugin } from './src/plugins/tsdoc';

/** Generation config for one output directory; a plain CLI run writes `./gen` without `openapi.json`. */
export const createOpenApiConfig = (outputPath: string): UserConfig => ({
  input: { path: '../backend/openapi.cache.json', watch: false },
  output: { path: outputPath },
  parser: { transforms: { readWrite: false } },
  plugins: [
    tsdocPlugin(),
    'zod',
    { name: '@hey-api/sdk', auth: false, responseStyle: 'data', validator: { request: false, response: 'zod' } },
    { name: '@hey-api/client-fetch', throwOnError: true },
  ],
});

export default defineConfig(createOpenApiConfig('./gen'));

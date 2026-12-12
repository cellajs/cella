// review:flipvanhaaren status:reviewed (2026-12-12, 7729459c)

import { definePluginConfig } from '@hey-api/openapi-ts';
import { handler } from './plugin';
import type { TsdocPlugin } from './types';

const defaultConfig: TsdocPlugin['Config'] = {
  dependencies: ['@hey-api/typescript'],
  handler,
  name: 'tsdoc',
  config: {},
};

export const defineConfig = definePluginConfig(defaultConfig);

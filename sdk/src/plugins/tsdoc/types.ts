// review:reviewed by:flipvanhaaren (2026-12-12, 5da7a407)

import type { DefinePlugin } from '@hey-api/openapi-ts';

export interface Config {
  name: 'tsdoc';
}

export type TsdocPlugin = DefinePlugin<Config>;

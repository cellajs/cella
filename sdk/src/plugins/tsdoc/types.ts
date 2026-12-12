// review:flipvanhaaren status:reviewed (2026-12-12, 5da7a407)

import type { DefinePlugin } from '@hey-api/openapi-ts';

export type Config = {
  name: 'tsdoc';
};

export type TsdocPlugin = DefinePlugin<Config>;

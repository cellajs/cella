// review:reviewed by:flipvanhaaren (2026-12-12, d73acbff)

import path from 'node:path';
import { testYjsDatabaseUrl } from 'shared/testing/test-db';
import { testYjsTokenPublicKey } from 'shared/testing/yjs-token-keys';
import { defineProject } from 'vitest/config';

const testSuite = process.env.TEST_SUITE || 'core';

const excludePatterns = ['**/node_modules/**'];
if (testSuite === 'core') excludePatterns.push('src/tests/integration/**');

export default defineProject({
  resolve: {
    alias: {
      '#': path.resolve(import.meta.dirname, '../backend/src'),
    },
  },
  test: {
    name: 'yjs',
    testTimeout: 15000,
    hookTimeout: 15000,
    globalSetup: testSuite === 'full' ? './src/tests/integration/global-setup.ts' : undefined,
    setupFiles: ['./src/tests/setup.ts'],
    include: ['src/**/*.test.ts'],
    exclude: excludePatterns,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      YJS_TOKEN_PUBLIC_KEY: testYjsTokenPublicKey,
      YJS_RELAY_SECRET: 'test-yjs-relay-secret-for-unit-tests',
      DATABASE_YJS_URL: testYjsDatabaseUrl,
    },
  },
});

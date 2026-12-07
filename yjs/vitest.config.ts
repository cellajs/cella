import path from 'node:path';
import { defineProject } from 'vitest/config';
import { testRuntimeDatabaseUrl } from 'shared/testing/test-db';
import { testYjsTokenPublicKey } from 'shared/testing/yjs-token-keys';

const testMode = process.env.TEST_MODE || 'core';

// Exclude integration tests unless in full mode
const excludePatterns = ['**/node_modules/**'];
if (testMode === 'core') excludePatterns.push('src/tests/integration/**');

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
    globalSetup: testMode === 'full' ? './src/tests/integration/global-setup.ts' : undefined,
    setupFiles: ['./src/tests/setup.ts'],
    include: ['src/**/*.test.ts'],
    exclude: excludePatterns,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      YJS_TOKEN_PUBLIC_KEY: testYjsTokenPublicKey,
      YJS_RELAY_SECRET: 'test-yjs-relay-secret-for-unit-tests',
      DATABASE_URL: testRuntimeDatabaseUrl,
      // The relay logs in as its own RLS-subject role, yjs_role, as in production.
      DATABASE_YJS_ROLE_PASSWORD: 'dev_password',
    },
  },
});

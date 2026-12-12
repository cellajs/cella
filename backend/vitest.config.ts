// review:flipvanhaaren status:reviewed (2026-12-12, 425c4898)

import path from 'node:path';
import { testDatabaseUrl, testRuntimeDatabaseUrl } from 'shared/testing/test-db';
import { testYjsTokenKeyMaterial } from 'shared/testing/yjs-token-keys';
import { defineConfig } from 'vitest/config';

const testMode = process.env.TEST_MODE || 'core';
// `runtime` runs the suite as `runtime_role` under RLS, the parity proof that authorization does not depend on RLS.
const dbRole = process.env.TEST_DB_ROLE === 'runtime' ? 'runtime' : 'admin';

const includePatterns = ['src/**/*.test.ts', 'tests/**/*.test.ts', 'bench/**/*.test.ts'];
const excludePatterns = ['**/node_modules/**'];
if (testMode === 'core') excludePatterns.push('tests/integration/**');

export default defineConfig({
  resolve: {
    alias: {
      '#': path.resolve(import.meta.dirname, './src'),
      '#json': path.resolve(import.meta.dirname, '../shared/json'),
    },
  },
  logLevel: 'error',
  test: {
    name: dbRole === 'runtime' ? 'backend-runtime' : 'backend',
    globalSetup: './tests/global-setup.ts',
    setupFiles: ['./tests/setup.ts'],
    clearMocks: true,
    testTimeout: 30000,
    hookTimeout: 30000,
    pool: 'threads',
    include: includePatterns,
    exclude: excludePatterns,
    env: {
      // Files run in parallel, each worker on its own database (tests/global-setup.ts, tests/setup.ts).
      TEST_DB_PER_WORKER: 'true',
      PINO_LOG_LEVEL: 'silent',
      NODE_ENV: 'test',
      COOKIE_SECRET: 'test-cookie-secret-for-unit-tests',
      UNSUBSCRIBE_SECRET: 'test-unsubscribe-secret',
      CDC_SECRET: 'test-cdc-secret-min16chars',
      YJS_TOKEN_PRIVATE_KEY: testYjsTokenKeyMaterial,
      YJS_RELAY_SECRET: 'test-yjs-relay-secret-min16',
      DATA_HASH_SECRET: 'test-data-hash-secret-min16',
      DATA_ENCRYPTION_KEY: 'test-data-encryption-key-minimum-32-chars',
      SYSTEM_ADMIN_IP_ALLOWLIST: '*',
      // A sign-in start refuses a provider without keys; the round trip itself never leaves the test process.
      GITHUB_CLIENT_ID: 'test-github-client-id',
      GITHUB_CLIENT_SECRET: 'test-github-client-secret',
      GOOGLE_CLIENT_ID: 'test-google-client-id',
      GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
      MICROSOFT_CLIENT_ID: 'test-microsoft-client-id',
      MICROSOFT_CLIENT_SECRET: 'test-microsoft-client-secret',
      // Presigning is pure local computation, so dummy credentials produce a signable URL.
      S3_ACCESS_KEY_ID: 'test-s3-access-key-id',
      S3_ACCESS_KEY_SECRET: 'test-s3-access-key-secret',
      DATABASE_URL: dbRole === 'runtime' ? testRuntimeDatabaseUrl : testDatabaseUrl,
      // Seeds and admin-only paths use the superuser in both roles.
      DATABASE_ADMIN_URL: testDatabaseUrl,
    },
  },
});

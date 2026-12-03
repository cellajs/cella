import path from 'node:path';
import { defineProject } from 'vitest/config';
import { testCdcDatabaseUrl } from 'shared/testing/test-db';

const testMode = process.env.TEST_MODE || 'core';

// Exclude integration tests unless in full mode (same gating as the yjs worker)
const excludePatterns = ['**/node_modules/**'];
if (testMode === 'core') excludePatterns.push('src/tests/integration/**');

export default defineProject({
  resolve: {
    alias: {
      '#': path.resolve(import.meta.dirname, '../backend/src'),
      '#json': path.resolve(import.meta.dirname, '../shared/json'),
    },
  },
  logLevel: 'error',
  test: {
    setupFiles: ['./src/tests/setup.ts'],
    testTimeout: 10000,
    include: ['src/**/*.test.ts'],
    exclude: excludePatterns,
    // The integration files share one database, and one of them runs the real pipeline on it: it would record the rows another file writes.
    fileParallelism: testMode === 'core',
    env: {
      NODE_ENV: 'test',
      // A database and a slot of the suite's own: slot names are one namespace for the whole server, and the suite drops its slot.
      DATABASE_CDC_URL: testCdcDatabaseUrl,
      CDC_SLOT_NAME: 'cdc_slot_integration',
      CDC_SECRET: 'test-cdc-secret-min16chars',
      // Backpressure integration test points the worker's WS client at a local stub server.
      BACKEND_INTERNAL_URL: 'http://127.0.0.1:4788',
    },
  },
});

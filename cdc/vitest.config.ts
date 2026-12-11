// review status:unreviewed

import path from 'node:path';
import { testCdcDatabaseUrl } from 'shared/testing/test-db';
import { defineProject } from 'vitest/config';

const testMode = process.env.TEST_MODE || 'core';

// Same gating as the Yjs relay's Vitest config.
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
    // Integration files share one database: the file running the pipeline would record the rows other files write.
    fileParallelism: testMode === 'core',
    env: {
      NODE_ENV: 'test',
      // The suite's own database and slot: slot names are server-wide, and the suite drops its slot.
      DATABASE_CDC_URL: testCdcDatabaseUrl,
      CDC_SLOT_NAME: 'cdc_slot_integration',
      CDC_SECRET: 'test-cdc-secret-min16chars',
      // The backpressure integration test points CDC's WebSocket client at a local stub server.
      BACKEND_INTERNAL_URL: 'http://127.0.0.1:4788',
    },
  },
});

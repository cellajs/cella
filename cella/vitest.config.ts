// review:flipvanhaaren status:reviewed (2026-12-11, 3858967f)

import { defineProject } from 'vitest/config';

/** Checks of the app's env schemas, docs, workflows and shared copies against the engine in @cellajs/cli. */
export default defineProject({
  logLevel: 'error',
  test: {
    include: ['tests/**/*.test.ts'],
    // The engine finds the app from the working directory: a run started inside cella/ moves to the app's root.
    setupFiles: ['./tests/app-root.ts'],
    testTimeout: 5000,
  },
});

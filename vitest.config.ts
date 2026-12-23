// review:reviewed by:flipvanhaaren (2026-12-11, 7358fb57)

import { coverageConfigDefaults, defineConfig } from 'vitest/config';

const coverageReporters = process.env.COVERAGE_REPORTERS === 'summary' ? ['json-summary'] : ['text-summary', 'html', 'lcov', 'json-summary'];

// UTC+2 (POSIX inverts the sign): a timestamp parsed without its zone fails in tests, which UTC would hide.
// Set before the worker pool starts: a worker's `Date` reads the zone from the C library, not its `process.env`.
process.env.TZ = 'Etc/GMT-2';

export default defineConfig({
  test: {
    passWithNoTests: true,
    // A `project` filter would make vitest match `coverage.include` per project root, where these globs match nothing.
    // Every package with a config of its own joins, an app's own packages too.
    projects: ['*/vitest.config.ts'],
    coverage: {
      provider: 'v8',
      reportsDirectory: '.coverage',
      // Keeps the last report for `pnpm cella stats` when a run aborts.
      clean: false,
      reportOnFailure: true,
      reporter: coverageReporters,
      include: [
        'backend/src/**/*.ts',
        'backend/bench/**/*.ts',
        'cdc/src/**/*.ts',
        'frontend/src/**/*.{ts,tsx}',
        'yjs/src/**/*.ts',
        'shared/**/*.ts',
        'sdk/src/**/*.ts',
      ],
      exclude: [
        ...coverageConfigDefaults.exclude,
        '**/*.{test,spec}.ts',
        '**/tests/**',
        '**/mocks/**',
        '**/*-mocks.ts',
        '**/scripts/**',
        'sdk/gen/**',
      ],
    },
  },
});

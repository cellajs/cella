// review:flipvanhaaren status:reviewed (2026-12-12, ba03ae79)

import { defineProject } from 'vitest/config';

// Root coverage excludes the generated output.
export default defineProject({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    fileParallelism: true,
  },
});

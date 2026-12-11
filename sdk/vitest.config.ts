// review status:unreviewed

import { defineProject } from 'vitest/config';

// Root coverage excludes the generated output.
export default defineProject({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    fileParallelism: true,
  },
});

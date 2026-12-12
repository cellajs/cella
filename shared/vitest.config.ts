// review:flipvanhaaren status:reviewed (2026-12-12, 53a44425)

import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    environment: 'node',
    include: ['**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.git/**', 'config/config.test.ts'],
    fileParallelism: true,
  },
});

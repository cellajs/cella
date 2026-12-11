// review status:unreviewed

import type { BenchSeed } from '@cellajs/cli/bench';
import { CORE_ID_VARIANTS } from './ids';
import { loadtestEmail } from './user';
import { TOTAL_USERS } from './user-constants';

export default [
  {
    table: 'emails',
    order: 30,
    idVariant: CORE_ID_VARIANTS.email,
    rows: ({ now }) => Array.from({ length: TOTAL_USERS }, (_, i) => ({ ...loadtestEmail(i), provenAt: now, createdAt: now })),
  },
] satisfies BenchSeed[];

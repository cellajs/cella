// review status:unreviewed

import type { BenchSeed } from '@cellajs/cli/bench';
import { CORE_ID_VARIANTS } from './ids';
import { loadtestOrganization } from './organization';

export default [
  {
    table: 'organizations',
    order: 40,
    idVariant: CORE_ID_VARIANTS.org,
    rows: ({ now }) => [{ ...loadtestOrganization(), createdAt: now }],
  },
] satisfies BenchSeed[];

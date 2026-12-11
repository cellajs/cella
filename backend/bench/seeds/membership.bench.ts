// review status:unreviewed

import type { BenchSeed } from '@cellajs/cli/bench';
import { TENANT_ID } from './ids';
import { loadtestOrgMembership } from './membership';
import { TOTAL_USERS } from './user-constants';

export default [
  {
    table: 'memberships',
    order: 50,
    cleanupWhere: `tenant_id = '${TENANT_ID}'`,
    rows: ({ now }) => Array.from({ length: TOTAL_USERS }, (_, i) => ({ ...loadtestOrgMembership(i), createdAt: now })),
  },
] satisfies BenchSeed[];

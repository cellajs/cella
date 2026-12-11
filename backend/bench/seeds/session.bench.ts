// review status:unreviewed

import type { BenchSeed } from '@cellajs/cli/bench';
import { DATA_HASH_SECRET } from '../config';
import { CORE_ID_VARIANTS } from './ids';
import { hashToken, sessionToken } from './session-auth';
import { loadtestSession } from './user';
import { TOTAL_USERS } from './user-constants';

export default [
  {
    table: 'sessions',
    order: 60,
    idVariant: CORE_ID_VARIANTS.session,
    rows: () => {
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      return Array.from({ length: TOTAL_USERS }, (_, i) => loadtestSession(i, hashToken(sessionToken(i), DATA_HASH_SECRET), expiresAt));
    },
  },
] satisfies BenchSeed[];

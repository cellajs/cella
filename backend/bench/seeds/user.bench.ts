// review status:unreviewed

import type { BenchSeed } from '@cellajs/cli/bench';
import { createPgConnection } from '#/db/create-connection';
import { insertUsers } from '#/modules/user/user-queries';
import { DB_URL } from '../config';
import { userId } from './ids';
import { loadtestUser } from './user';
import { TOTAL_USERS } from './user-constants';

export default [
  {
    kind: 'custom',
    name: 'users',
    order: 20,
    cleanup: async ({ client }) => {
      const ids = Array.from({ length: TOTAL_USERS }, (_, i) => userId(i));
      await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
      await client.query('DELETE FROM actors WHERE id = ANY($1::uuid[])', [ids]);
    },
    seed: async ({ now }) => {
      const users = Array.from({ length: TOTAL_USERS }, (_, i) => ({ ...loadtestUser(i), createdAt: now }));
      // The user insert writes the actor rows too and takes a Drizzle connection.
      const db = createPgConnection(DB_URL, { max: 1 });
      try {
        await insertUsers({ var: { db } }, { users });
      } finally {
        await db.$client.end();
      }
    },
  },
] satisfies BenchSeed[];

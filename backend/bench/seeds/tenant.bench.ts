// review status:unreviewed

import type { BenchPool, BenchSeed } from '@cellajs/cli/bench';
import type { Restrictions } from '#/modules/tenants/tenants-schema';
import type { MergePatch } from '#/utils/merge-patch';
import { TENANT_ID } from './ids';

/** Lifts the attachment cap, which the seeded attachments exceed, and sets a points budget no scenario spends. */
export async function upsertBenchTenant(pool: BenchPool, id: string, now: string): Promise<void> {
  const patch = { quotas: { attachment: 'unlimited' }, rateLimits: { apiPointsPerHour: 10_000_000 } } satisfies MergePatch<Restrictions>;
  const restrictions = JSON.stringify(patch);
  await pool.query(
    'INSERT INTO tenants (id, restrictions, created_at) VALUES ($1, $2::jsonb, $3) ON CONFLICT (id) DO UPDATE SET restrictions = $2::jsonb',
    [id, restrictions, now],
  );
}

export default [
  {
    kind: 'custom',
    name: 'tenant',
    order: 10,
    cleanup: async ({ client }) => {
      await client.query('DELETE FROM tenants WHERE id = $1', [TENANT_ID]);
    },
    seed: ({ now, pool }) => upsertBenchTenant(pool, TENANT_ID, now),
  },
  {
    kind: 'custom',
    name: 'activities',
    order: 90,
    cleanup: async ({ client }) => {
      await client.query('DELETE FROM activities WHERE tenant_id = $1', [TENANT_ID]);
    },
  },
] satisfies BenchSeed[];

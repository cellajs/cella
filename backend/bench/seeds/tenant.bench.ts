import type { BenchPool, BenchSeed } from '@cellajs/cli/bench';
import type { Restrictions } from '#/modules/tenants/tenants-schema';
import type { MergePatch } from '#/utils/merge-patch';
import { TENANT_ID } from './ids';

/** Lifts the attachment cap, which the seeded attachments exceed, and sets a points budget no scenario spends. */
export async function upsertBenchTenant(pool: BenchPool, id: string, name: string, now: string): Promise<void> {
  const patch = { quotas: { attachment: 'unlimited' }, rateLimits: { apiPointsPerHour: 10_000_000 } } satisfies MergePatch<Restrictions>;
  const restrictions = JSON.stringify(patch);
  await pool.query(
    'INSERT INTO tenants (id, name, restrictions, created_at) VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT (id) DO UPDATE SET restrictions = $3::jsonb',
    [id, name, restrictions, now],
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
    seed: ({ now, pool }) => upsertBenchTenant(pool, TENANT_ID, 'Load Test Tenant', now),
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

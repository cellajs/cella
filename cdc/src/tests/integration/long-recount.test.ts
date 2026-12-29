// review:unreviewed

import { setTimeout as sleep } from 'node:timers/promises';
import { eq, sql } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { syncIncidentsTable, syncStateTable } from '#/modules/entities/sync-state-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';

const statementMs = 1000;

// CDC's normal pool gives a statement a second, and its client ends the connection five seconds later.
vi.mock('../../constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../constants')>();
  return { ...actual, resourceLimits: { ...actual.resourceLimits, database: { ...actual.resourceLimits.database, statementMs } } };
});

const { cdcDb } = await import('../../lib/db');
const { fence } = await import('../../lib/fence');
const { rebuildSyncCounters } = await import('../../pipeline/sync-counters');

/** The TEST_SUITE gate is in vitest.config.ts. */
const ready = await cdcDb
  .execute(sql`SELECT 1 FROM sync_state LIMIT 1`)
  .then(() => true)
  .catch(() => false);

describe.skipIf(!ready)('A recount longer than the statement limit of the other queries (integration)', () => {
  const organizationId = generateId();

  beforeAll(async () => {
    await cdcDb.execute(sql`INSERT INTO tenants (id) VALUES (${organizationId})`);
    await cdcDb.insert(organizationsTable).values({ ...mockOrganization({ id: organizationId }), slug: `long-${organizationId}` });
  });

  afterAll(async () => {
    fence.close();
    await cdcDb.update(syncStateTable).set({ fence: null }).where(eq(syncStateTable.id, 'sync'));
    await cdcDb.delete(syncIncidentsTable).where(sql`${organizationId} = ANY(${syncIncidentsTable.organizationIds})`);
    await cdcDb.execute(sql`DELETE FROM channel_counters WHERE channel_id = ${organizationId}`);
    await cdcDb.delete(organizationsTable).where(eq(organizationsTable.id, organizationId));
    await cdcDb.execute(sql`DELETE FROM tenants WHERE id = ${organizationId}`);
  });

  // On the normal pool the client ended the connection of every recount over 65 seconds: a rebuild of a large database never finished.
  it('completes: the rebuild waits out a lock that lasts past that limit and past the client deadline behind it', async () => {
    let rebuilding: Promise<void> = Promise.resolve();
    await cdcDb.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE invitations IN ACCESS EXCLUSIVE MODE`);
      rebuilding = rebuildSyncCounters('requested', [organizationId]);
      rebuilding.catch(() => undefined);
      await sleep(statementMs + 6000);
    });

    await expect(rebuilding).resolves.toBeUndefined();
    expect(await cdcDb.$count(syncIncidentsTable, sql`${organizationId} = ANY(${syncIncidentsTable.organizationIds})`)).toBe(1);
  }, 30_000);
});

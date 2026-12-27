// review:unreviewed

import pg from 'pg';
import { appConfig } from 'shared';
import { testDatabaseUrl } from 'shared/testing/test-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findOrphanedLogs, retireDocument } from '../../data/storage';
import { cleanupSeed, seedOrg } from './seed';

const entityType = appConfig.productEntityTypes[0];

// Two tenants test that the sweep crosses a tenant boundary the RLS policy would otherwise hide.
const orgs = { a: '00000000-0000-4000-a000-000000000021', b: '00000000-0000-4000-a000-000000000022' };
const docs = {
  /** Unstamped for a day, with a log row as old: the log a crash left unsaved. */
  staleA: '30000000-0000-4000-a000-000000000001',
  staleB: '30000000-0000-4000-a000-000000000002',
  /** Stamped just now, with an old log row: an open session that has not compacted yet. */
  freshA: '30000000-0000-4000-a000-000000000003',
  /** Old session row, but a log row younger than the grace period: an open session on another relay. */
  activeLogA: '30000000-0000-4000-a000-000000000004',
  /** Unstamped for a day with nothing logged: a document at rest, its base outliving its sessions. */
  idleA: '30000000-0000-4000-a000-000000000005',
};

async function seed(client: pg.Client) {
  await seedOrg(client, orgs.a, 'yjs-sweep-org-a');
  await seedOrg(client, orgs.b, 'yjs-sweep-org-b');
  const insert = (entityId: string, organizationId: string, age: string) =>
    client.query(
      `INSERT INTO yjs_documents (entity_type, entity_id, organization_id, state, updated_at)
       VALUES ($1, $2, $3, '\\x00', now() - $4::interval) ON CONFLICT DO NOTHING`,
      [entityType, entityId, organizationId, age],
    );
  const log = (entityId: string, organizationId: string, age: string) =>
    client.query(
      `INSERT INTO yjs_updates (entity_type, entity_id, organization_id, payload, created_at)
       VALUES ($1, $2, $3, '\\x00', now() - $4::interval)`,
      [entityType, entityId, organizationId, age],
    );
  await insert(docs.staleA, orgs.a, '1 day');
  await log(docs.staleA, orgs.a, '1 day');
  await insert(docs.staleB, orgs.b, '1 day');
  await log(docs.staleB, orgs.b, '1 day');
  await insert(docs.freshA, orgs.a, '0 seconds');
  await log(docs.freshA, orgs.a, '1 day');
  await insert(docs.activeLogA, orgs.a, '1 day');
  await log(docs.activeLogA, orgs.a, '0 seconds');
  await insert(docs.idleA, orgs.a, '1 day');
}

describe('startup sweep under RLS (yjs_role)', () => {
  let admin: pg.Client;
  const cleanup = () => cleanupSeed(admin, { organizationIds: Object.values(orgs) });

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: testDatabaseUrl });
    await admin.connect();
    await cleanup();
    await seed(admin);
  });

  afterAll(async () => {
    await cleanup();
    await admin.end();
  });

  it('lists documents with an unsaved log from every tenant through tenant-scoped reads, skipping stamped rows, active logs and rows with nothing logged', async () => {
    const orphaned = await findOrphanedLogs(60_000);
    const ours = orphaned.filter((doc) => Object.values(orgs).includes(doc.organizationId));
    expect(ours.map((doc) => doc.entityId).sort()).toEqual([docs.staleA, docs.staleB].sort());
    expect(ours.find((doc) => doc.entityId === docs.staleB)?.organizationId).toBe(orgs.b);
  });

  it('deletes a swept document inside its own tenant scope', async () => {
    await retireDocument({ entityType, entityId: docs.staleA, organizationId: orgs.a });
    const { rowCount } = await admin.query('SELECT 1 FROM yjs_documents WHERE entity_id = $1', [docs.staleA]);
    expect(rowCount).toBe(0);
    const other = await admin.query('SELECT 1 FROM yjs_documents WHERE entity_id = $1', [docs.staleB]);
    expect(other.rowCount).toBe(1);
  });
});

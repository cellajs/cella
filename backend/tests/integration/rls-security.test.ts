// review:unreviewed

import { randomUUID } from 'node:crypto';
import { eq, getColumns, getTableName, sql, TransactionRollbackError } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { appConfig, entityIdColumnName, hierarchy, type ProductEntityType, seenWindowMs } from 'shared';
import { numberedProductTypes } from 'shared/numbered-products';
import { getRows, testAdminRoleDatabaseUrl, testRuntimeDatabaseUrl } from 'shared/testing/test-db';
import { buildTestEntityHierarchyPlan, type TestEntityHierarchyPlan } from 'shared/testing/test-entity-hierarchy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type DbOrTx, baseDb as maintenanceDb } from '#/db/db';
import { membershipImmutableColumns } from '#/db/immutability-triggers';
import { tenantReadById } from '#/db/tenant-transaction';
import { buildInsertableProduct } from '#/mocks';
import { findSubjectRows, type NotificationSource } from '#/modules/notification/notification-sources';
import { findUnseenCountsByUser } from '#/modules/seen/seen-queries';
import { entityTables, getEntityTable } from '#/tables';

// Deterministic ids so cleanup can target the rows; a tenant's id is its organization's.
const userAId = '00000000-0000-4000-a000-000000000001';
const userBId = '00000000-0000-4000-a000-000000000002';
const organizationAId = '00000000-0000-4000-a000-000000000003';
const organizationBId = '00000000-0000-4000-a000-000000000004';
/** An organization id no row carries: any row a statement touches under it belongs to another tenant. */
const emptyOrganizationId = '00000000-0000-4000-a000-000000000000';
const membershipAId = '00000000-0000-4000-a000-000000000006';
const membershipBId = '00000000-0000-4000-a000-000000000007';
const attachmentAId = '00000000-0000-4000-a000-00000000000e';
const activityAId = 'rls-activity-001';

let runtimeDb: NodePgDatabase;

let rolesAvailable = false;
let requiredTablesAvailable = false;
let seenByAvailable = false;

const quoteIdent = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`;

async function seedEntityHierarchy(plan: TestEntityHierarchyPlan, createdBy: string, slugPrefix: string) {
  for (const row of plan.seedChannelRows) {
    // Every ancestor id column is NOT NULL on channel tables.
    const ancestorNames = sql.join(
      row.ancestorColumns.map((column) => sql.raw(quoteIdent(column.columnName))),
      sql`, `,
    );
    const ancestorValues = sql.join(
      row.ancestorColumns.map((column) => sql`${column.id}`),
      sql`, `,
    );
    await maintenanceDb.execute(sql`
      INSERT INTO ${sql.raw(quoteIdent(row.tableName))}
        (id, entity_type, name, slug, created_by, ${ancestorNames})
      VALUES
        (${row.id}, ${row.channelType}, ${`RLS ${row.channelType}`}, ${`${slugPrefix}-${row.channelType}-${row.id.slice(0, 8)}`}, ${createdBy}, ${ancestorValues})
      ON CONFLICT (id) DO NOTHING
    `);
  }
}

async function cleanupEntityHierarchy(executor: Pick<typeof maintenanceDb, 'execute'>, ...plans: TestEntityHierarchyPlan[]) {
  for (const row of plans.flatMap((plan) => plan.seedChannelRows).reverse()) {
    await executor.execute(sql`DELETE FROM ${sql.raw(quoteIdent(row.tableName))} WHERE id = ${row.id}`);
  }
}

/** Product entities are the RLS-subject tables: one tenant policy each. */
const rlsProductTypes = appConfig.productEntityTypes;

interface RlsProductFixture {
  entityType: ProductEntityType;
  table: string;
  /** The seeded row of tenant A and organization A. */
  rowId: string;
  /** The seeded row's name. */
  rowName: string;
  /** Deepest seeded ancestor, matching findUnseenCountsByUser's COALESCE attribution. */
  homeChannelId: string;
  plan: TestEntityHierarchyPlan;
  insert: (exec: NodePgDatabase | NodePgTx, p: { id: string; organizationId: string; createdBy: string }) => Promise<unknown>;
  /** Seeds the row on the maintenance connection; idempotent. */
  seed: () => Promise<void>;
  cleanup: () => Promise<void>;
}

// Attachment keeps a fixed id so the attachment-specific blocks can target it directly.
const rlsProductRowIds: Partial<Record<ProductEntityType, string>> = { attachment: attachmentAId };

const makeRlsProductFixture = (entityType: ProductEntityType): RlsProductFixture => {
  const table = getEntityTable(entityType);
  const rowId = rlsProductRowIds[entityType] ?? randomUUID();
  const rowName = `RLS ${entityType}`;
  const plan = buildTestEntityHierarchyPlan({ entityType, organizationId: organizationAId, makeChannelId: () => randomUUID() });
  const homeChannelId = plan.sqlChannelColumns[0]?.id ?? organizationAId;

  const buildRow = (p: { id: string; organizationId: string; createdBy: string }, extra: Record<string, unknown> = {}) =>
    // TS cannot verify a dynamically-built row against the union insert type.
    buildInsertableProduct(entityType, {
      id: p.id,
      createdBy: p.createdBy,
      updatedBy: null,
      deletedBy: null,
      ...plan.channelIdColumns,
      organizationId: p.organizationId,
      // Recent so the unseen-count tests attribute it; the mock's createdAt is a random past date.
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      // `findUnseenCountsByUser` hides unpublished drafts.
      ...('publishedAt' in getColumns(table) ? { publishedAt: new Date().toISOString() } : {}),
      seq: 0,
      ...extra,
    }) as never;

  return {
    entityType,
    table: getTableName(table),
    rowId,
    rowName,
    homeChannelId,
    plan,
    insert: async (exec, p) => {
      await exec.insert(table).values(buildRow(p));
    },
    seed: async () => {
      await maintenanceDb
        .insert(table)
        .values(buildRow({ id: rowId, organizationId: organizationAId, createdBy: userAId }, { name: rowName }))
        .onConflictDoNothing();
    },
    cleanup: async () => {
      await maintenanceDb.delete(table).where(eq(table.id, rowId));
    },
  };
};

const iterableRlsProducts = rlsProductTypes.map((t) => [t, makeRlsProductFixture(t)] as const);

/** The fixtures whose table exists in the test database, set in `beforeAll`. */
let activeRlsProducts: { type: string; fixture: RlsProductFixture }[] = [];

async function checkRolesExist(): Promise<boolean> {
  const rows = getRows<{ exists: boolean }>(
    await maintenanceDb.execute(sql`SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'runtime_role') as exists`),
  );
  return rows[0]?.exists === true;
}

async function tableExists(tableName: string): Promise<boolean> {
  const rows = getRows<{ exists: boolean }>(
    await maintenanceDb.execute(sql`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ${tableName}
      ) AS exists
    `),
  );
  return rows[0]?.exists === true;
}

async function checkRequiredTablesExist(): Promise<boolean> {
  // Tables every app has; an app's own product tables are checked per fixture.
  const requiredTables = ['attachments', 'organizations', 'memberships'];
  const results = await Promise.all(requiredTables.map((tableName) => tableExists(tableName)));
  return results.every(Boolean);
}

/** Seed via maintenanceDb (superuser) so RLS does not block the inserts. */
async function setupTestData() {
  await maintenanceDb.execute(sql`
    INSERT INTO tenants (id, status, created_at, updated_at)
    VALUES
      (${organizationAId}, 'active', NOW(), NOW()),
      (${organizationBId}, 'active', NOW(), NOW())
    ON CONFLICT (id) DO NOTHING
  `);

  // users.id is a foreign key to actors.id, so the actor row comes first
  await maintenanceDb.execute(sql`
    INSERT INTO actors (id, kind, created_at)
    VALUES (${userAId}, 'user', NOW()), (${userBId}, 'user', NOW())
    ON CONFLICT (id) DO NOTHING
  `);

  await maintenanceDb.execute(sql`
    INSERT INTO users (id, entity_type, name, slug, email, created_at)
    VALUES
      (${userAId}, 'user', 'RLS User A', ${`rls-user-a-${Date.now()}`}, ${`rls-a-${Date.now()}@test.com`}, NOW()),
      (${userBId}, 'user', 'RLS User B', ${`rls-user-b-${Date.now()}`}, ${`rls-b-${Date.now()}@test.com`}, NOW())
    ON CONFLICT (id) DO NOTHING
  `);

  await maintenanceDb.execute(sql`
    INSERT INTO organizations (id, entity_type, name, slug, created_by, created_at)
    VALUES
      (${organizationAId}, 'organization', 'RLS Org A', ${`rls-org-a-${Date.now()}`}, ${userAId}, NOW()),
      (${organizationBId}, 'organization', 'RLS Org B', ${`rls-org-b-${Date.now()}`}, ${userBId}, NOW())
    ON CONFLICT (id) DO NOTHING
  `);

  for (const { fixture } of activeRlsProducts) {
    await seedEntityHierarchy(fixture.plan, userAId, `rls-a-${Date.now()}`);
  }

  await maintenanceDb.execute(sql`
    INSERT INTO memberships (id, channel_type, channel_id, user_id, role, created_by, display_order, organization_id)
    VALUES
      (${membershipAId}, 'organization', ${organizationAId}, ${userAId}, 'admin', ${userAId}, 1, ${organizationAId}),
      (${membershipBId}, 'organization', ${organizationBId}, ${userBId}, 'admin', ${userBId}, 1, ${organizationBId})
    ON CONFLICT (id) DO NOTHING
  `);

  for (const { fixture } of activeRlsProducts) {
    await fixture.seed();
  }

  // Activity row for the append-only trigger test; table_name is a plain varchar with no FK.
  const activityTable = activeRlsProducts[0]?.fixture.table ?? 'attachments';
  await maintenanceDb.execute(sql`
    INSERT INTO activities (id, organization_id, action, table_name, type, created_at, kind, outcome, source)
    VALUES (${activityAId}, ${organizationAId}, 'create', ${activityTable}, 'entity', NOW(), 'content', 'success', 'none')
    ON CONFLICT DO NOTHING
  `);
}

/** Reverse creation order, FKs require it. */
async function cleanupTestData() {
  await maintenanceDb.execute(sql`DELETE FROM activities WHERE id = ${activityAId}`);
  for (const { fixture } of activeRlsProducts) {
    await fixture.cleanup();
  }
  // One transaction: the organization-keeps-an-admin check is deferred to commit, when the organizations are gone too.
  await maintenanceDb.transaction(async (tx) => {
    await tx.execute(sql`DELETE FROM memberships WHERE id IN (${membershipAId}, ${membershipBId})`);
    await cleanupEntityHierarchy(tx, ...activeRlsProducts.map(({ fixture }) => fixture.plan));
    await tx.execute(sql`DELETE FROM organizations WHERE id IN (${organizationAId}, ${organizationBId})`);
  });
  await maintenanceDb.execute(sql`DELETE FROM users WHERE id IN (${userAId}, ${userBId})`);
  await maintenanceDb.execute(sql`DELETE FROM actors WHERE id IN (${userAId}, ${userBId})`);
  await maintenanceDb.execute(sql`DELETE FROM tenants WHERE id IN (${organizationAId}, ${organizationBId})`);
}

/** Unwrap DrizzleQueryError to the PG error so trigger/constraint messages can be matched. */
const unwrapDrizzle = <T>(promise: Promise<T>) =>
  promise.catch((err) => {
    throw err.cause ?? err;
  });

/** Avoids an `as unknown as` cast between a transaction and the database. */
type NodePgTx = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

/** Runs `run` as `runtime_role` with the organization set, as a request does. */
const asRuntimeRole = <R>(organizationId: string, run: (tx: NodePgTx) => Promise<R>): Promise<R> =>
  runtimeDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.organization_id', ${organizationId}, true)`);
    return run(tx);
  });

async function queryAsRuntimeRole<T = Record<string, unknown>>(organizationId: string, queryFn: (tx: NodePgTx) => Promise<unknown>): Promise<T[]> {
  return getRows<T>(await asRuntimeRole(organizationId, queryFn));
}

/**
 * Counts the rows `statement` touches as `runtime_role`, in a transaction that always rolls back.
 * @param organizationId - The organization the transaction specifies; empty for none.
 */
async function rowsTouched(organizationId: string, statement: string): Promise<number> {
  let touched = Number.NaN;
  await runtimeDb
    .transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.organization_id', ${organizationId}, true)`);
      // One statement gives one result; the driver types a batch of them as an array.
      const result = await tx.execute(sql.raw(statement));
      touched = Array.isArray(result) ? Number.NaN : (result.rowCount ?? Number.NaN);
      tx.rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof TransactionRollbackError)) throw error;
    });
  return touched;
}

/** Queries as `runtime_role` with no tenant set: a fail-closed read yields no row. */
async function queryWithoutChannel<T = Record<string, unknown>>(queryFn: (tx: NodePgTx) => Promise<unknown>): Promise<T[]> {
  return runtimeDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.organization_id', '', true)`);
    const result = await queryFn(tx);
    return getRows<T>(result);
  });
}

describe('RLS Security Tests', () => {
  // The read transaction of code with no request behind it (CDC listeners, jobs): the app's own helper, not a copy.
  describe('tenantReadById', () => {
    it('sets the tenant for its transaction only', async () => {
      const inside = await tenantReadById(organizationAId, async (tx) =>
        getRows<{ organization: string }>(await tx.execute(sql`SELECT current_setting('app.organization_id', true) AS organization`)),
      );
      expect(inside[0]).toEqual({ organization: organizationAId });

      // Transaction-scoped: the pooled connection carries no organization into its next statement.
      const after = getRows<{ value: string | null }>(await maintenanceDb.execute(sql`SELECT current_setting('app.organization_id', true) AS value`));
      expect(after[0]?.value ?? '').toBe('');
    });

    it('rejects a write', async () => {
      await expect(
        unwrapDrizzle(
          tenantReadById(organizationAId, (tx) =>
            tx.execute(sql`
              INSERT INTO tenants (id, status, created_at, updated_at)
              VALUES (${emptyOrganizationId}, 'active', NOW(), NOW())
            `),
          ),
        ),
      ).rejects.toThrow(/read-only transaction/);
    });

    it('must not inline an id that is not a UUID into the text that opens the transaction', async () => {
      let ran = false;
      const attempt = tenantReadById(`${organizationAId}', true), set_config('app.organization_id', '${organizationBId}`, async () => {
        ran = true;
      });
      await expect(attempt).rejects.toThrow(/not a UUID/);
      expect(ran).toBe(false);
    });

    it('keeps a nested transaction a savepoint: its failure undoes its own work and keeps the tenant of the transaction', async () => {
      const after = await tenantReadById(organizationAId, async (tx) => {
        await tx.execute(sql`SELECT set_config('app.probe', 'outer', true)`);
        await expect(
          tx.transaction(async (inner) => {
            await inner.execute(sql`SELECT set_config('app.probe', 'inner', true)`);
            throw new Error('inner failure');
          }),
        ).rejects.toThrow('inner failure');
        return getRows<{ probe: string; tenant: string }>(
          await tx.execute(sql`SELECT current_setting('app.probe', true) AS probe, current_setting('app.organization_id', true) AS tenant`),
        );
      });
      expect(after[0]).toEqual({ probe: 'outer', tenant: organizationAId });
    });

    it('returns the connection of a failed transaction to the pool', async () => {
      const pool = maintenanceDb.$client;
      const poolMax = 'totalCount' in pool ? (pool.options.max ?? 10) : 10;
      for (let attempt = 0; attempt <= poolMax; attempt++) {
        await expect(tenantReadById(organizationAId, () => Promise.reject(new Error('failed read')))).rejects.toThrow('failed read');
      }
      await expect(tenantReadById(organizationAId, async () => 'served')).resolves.toBe('served');
    });
  });
});

/** Checked at module load: the suite skips on a database without the roles or the base tables. */
const rlsSuiteReady = await (async () => {
  try {
    return (await checkRolesExist()) && (await checkRequiredTablesExist());
  } catch {
    return false;
  }
})();

(rlsSuiteReady ? describe : describe.skip)('RLS Policy Verification', () => {
  beforeAll(async () => {
    requiredTablesAvailable = await checkRequiredTablesExist();
    if (!requiredTablesAvailable) {
      console.warn('required RLS tables not available, skipping RLS policy tests');
      return;
    }

    rolesAvailable = await checkRolesExist();

    if (!rolesAvailable) {
      console.warn('runtime_role not available, skipping RLS policy tests');
      return;
    }

    runtimeDb = drizzle({ connection: { connectionString: testRuntimeDatabaseUrl, connectionTimeoutMillis: 5_000 } });

    const rows = getRows<{ role: string }>(await runtimeDb.execute(sql`SELECT current_user as role`));
    expect(rows[0].role).toBe('runtime_role');

    activeRlsProducts = [];
    for (const [type, fixture] of iterableRlsProducts) {
      if (await tableExists(fixture.table)) activeRlsProducts.push({ type, fixture });
    }

    await setupTestData();

    // seen_by may be absent in a minimal test DB.
    seenByAvailable = await tableExists('seen_by');
  });

  afterAll(async () => {
    if (!rolesAvailable || !requiredTablesAvailable) return;
    await cleanupTestData();
  });

  // The app isolates organizations; channel and membership tables carry no RLS, which schema-verification checks.

  describe('Tenant-scoped attachment access', () => {
    it('should deny access to attachments in another tenant', async () => {
      const rows = await queryAsRuntimeRole(organizationBId, async (tx) => tx.execute(sql`SELECT id FROM attachments WHERE id = ${attachmentAId}`));
      expect(rows).toHaveLength(0);
    });

    it('should allow access to attachments within own tenant', async () => {
      const rows = await queryAsRuntimeRole<{ id: string }>(organizationAId, async (tx) =>
        tx.execute(sql`SELECT id FROM attachments WHERE id = ${attachmentAId}`),
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe(attachmentAId);
    });

    it('should deny access to attachments in a transaction without a tenant', async () => {
      const rows = await queryWithoutChannel(async (tx) => tx.execute(sql`SELECT id FROM attachments WHERE id = ${attachmentAId}`));
      expect(rows).toHaveLength(0);
    });
  });

  describe('Unseen counts (seen-tracking RLS regression)', () => {
    // RLS hides every row from a `runtime_role` read with no tenant set: unseen reads must run in a transaction of the tenant.
    interface UnseenRow {
      channelId: string;
      productType: string;
      unseenCount: number;
    }
    const trackedProduct = iterableRlsProducts.find(([type]) => (appConfig.seenTrackedProductTypes as readonly string[]).includes(type));
    const [trackedType, trackedFixture] = trackedProduct ?? [undefined, undefined];
    const cutoff = () => new Date(Date.now() - seenWindowMs).toISOString();
    const countUnseen = (tx: NodePgTx) =>
      findUnseenCountsByUser({ var: { db: tx } } as Parameters<typeof findUnseenCountsByUser>[0], {
        userId: userAId,
        channels: [{ id: trackedFixture?.homeChannelId ?? organizationAId, cutoff: cutoff() }],
        productTypes: appConfig.seenTrackedProductTypes,
        // The app's read filter is open here: the tenant policy alone decides what counts.
        readableWhereByType: Object.fromEntries(appConfig.seenTrackedProductTypes.map((type) => [type, sql`true`])),
      });

    it('counts in-window unseen entities in a transaction of the tenant', async () => {
      if (!rolesAvailable || !requiredTablesAvailable || !seenByAvailable || !trackedFixture) return;
      const rows = await queryAsRuntimeRole<UnseenRow>(organizationAId, countUnseen);
      const homeRow = rows.find((r) => r.channelId === trackedFixture.homeChannelId);
      expect(homeRow).toBeDefined();
      expect(homeRow?.productType).toBe(trackedType);
      expect(homeRow?.unseenCount).toBe(1);
    });

    it('returns zero in a transaction without a tenant (RLS regression canary)', async () => {
      if (!rolesAvailable || !requiredTablesAvailable || !seenByAvailable || !trackedFixture) return;
      // Fails if getUnseenCounts drops back to a baseDb read without a tenant.
      const rows = await queryWithoutChannel<UnseenRow>(countUnseen);
      expect(rows).toHaveLength(0);
    });

    it('drops the count once the entity is marked seen', async () => {
      if (!rolesAvailable || !requiredTablesAvailable || !seenByAvailable || !trackedFixture) return;
      await maintenanceDb.execute(sql`
        INSERT INTO seen_by (user_id, product_id, product_type)
        VALUES (${userAId}, ${trackedFixture.rowId}, ${trackedType})
      `);
      try {
        const rows = await queryAsRuntimeRole<UnseenRow>(organizationAId, countUnseen);
        expect(rows.find((r) => r.channelId === trackedFixture.homeChannelId)).toBeUndefined();
      } finally {
        await maintenanceDb.execute(sql`DELETE FROM seen_by WHERE user_id = ${userAId} AND product_id = ${trackedFixture.rowId}`);
      }
    });
  });

  describe('Writes on RLS tables', () => {
    describe.each(iterableRlsProducts)('%s', (_type, fixture) => {
      it('must not insert a row for another tenant', async () => {
        // `fixture.insert` returns no row: only the policy's check on the written row can reject it.
        const insert = queryAsRuntimeRole(organizationAId, async (tx) =>
          fixture.insert(tx, { id: randomUUID(), organizationId: organizationBId, createdBy: userAId }),
        );
        await expect(unwrapDrizzle(insert)).rejects.toThrow(/row-level security policy/);
      });

      it('must not insert a row without a tenant', async () => {
        const insert = queryWithoutChannel(async (tx) =>
          fixture.insert(tx, { id: randomUUID(), organizationId: organizationAId, createdBy: userAId }),
        );
        await expect(unwrapDrizzle(insert)).rejects.toThrow(/row-level security policy/);
      });

      it('must not reach another tenant with an UPDATE that matches no row', async () => {
        // With no WHERE or RETURNING no read check runs: the policy's expression alone keeps tenant A's row untouched.
        expect(await rowsTouched(emptyOrganizationId, `UPDATE ${fixture.table} SET name = 'Reached'`)).toBe(0);
        expect(await rowsTouched('', `UPDATE ${fixture.table} SET name = 'Reached'`)).toBe(0);
      });

      it('should allow INSERT as runtime_role', async () => {
        const id = randomUUID();
        await asRuntimeRole(organizationAId, async (tx) => fixture.insert(tx, { id, organizationId: organizationAId, createdBy: userAId }));
        await maintenanceDb.execute(sql.raw(`DELETE FROM ${fixture.table} WHERE id = '${id}'`));
      });

      it('should allow UPDATE as runtime_role, and the row changes', async () => {
        const updated = await queryAsRuntimeRole<{ id: string }>(organizationAId, async (tx) =>
          tx.execute(sql.raw(`UPDATE ${fixture.table} SET name = 'Updated Row' WHERE id = '${fixture.rowId}' RETURNING id`)),
        );
        // A policy that leaves no row to update makes the statement a silent no-op, so the row count is the proof.
        expect(updated.map((r) => r.id)).toEqual([fixture.rowId]);
        const [row] = getRows<{ name: string }>(
          await maintenanceDb.execute(sql.raw(`SELECT name FROM ${fixture.table} WHERE id = '${fixture.rowId}'`)),
        );
        expect(row.name).toBe('Updated Row');
        await maintenanceDb.execute(sql.raw(`UPDATE ${fixture.table} SET name = '${fixture.rowName}' WHERE id = '${fixture.rowId}'`));
      });

      // Injected SQL in a request hard-deletes no row of its own tenant: only the retention run, as the owner, does.
      it('must not let runtime_role hard-delete a row of its tenant', async () => {
        const id = randomUUID();
        await fixture.insert(maintenanceDb, { id, organizationId: organizationAId, createdBy: userAId });
        const hardDelete = asRuntimeRole(organizationAId, async (tx) => tx.execute(sql.raw(`DELETE FROM ${fixture.table} WHERE id = '${id}'`)));
        await expect(unwrapDrizzle(hardDelete)).rejects.toThrow(/permission denied/);
        const rows = getRows(await maintenanceDb.execute(sql.raw(`SELECT id FROM ${fixture.table} WHERE id = '${id}'`)));
        await maintenanceDb.execute(sql.raw(`DELETE FROM ${fixture.table} WHERE id = '${id}'`));
        expect(rows).toHaveLength(1);
      });
    });

    it.skipIf(iterableRlsProducts.length === 0)('should allow inserting a yjs_document as runtime_role', async () => {
      const [entityType, fixture] = iterableRlsProducts[0];
      await queryAsRuntimeRole(organizationAId, async (tx) =>
        tx.execute(sql`
          INSERT INTO yjs_documents (entity_type, entity_id, organization_id, state)
          VALUES (${entityType}, ${fixture.rowId}, ${organizationAId}, '\\x00')
          ON CONFLICT (entity_type, entity_id) DO NOTHING
        `),
      );
      await maintenanceDb.execute(sql`DELETE FROM yjs_documents WHERE entity_id = ${fixture.rowId}`);
    });

    it.skipIf(iterableRlsProducts.length === 0)('must not insert a yjs_document for another tenant', async () => {
      const [entityType] = iterableRlsProducts[0];
      const entityId = randomUUID();
      const insert = queryAsRuntimeRole(organizationAId, async (tx) =>
        tx.execute(sql`
          INSERT INTO yjs_documents (entity_type, entity_id, organization_id, state)
          VALUES (${entityType}, ${entityId}, ${organizationBId}, '\\x00')
        `),
      );
      await expect(unwrapDrizzle(insert)).rejects.toThrow(/row-level security policy/);
    });
  });

  describe('Foreign key enforcement', () => {
    describe.each(iterableRlsProducts)('%s', (_type, fixture) => {
      it('should reject INSERT into an organization that does not exist', async () => {
        await expect(
          unwrapDrizzle(fixture.insert(maintenanceDb, { id: randomUUID(), organizationId: emptyOrganizationId, createdBy: userAId })),
        ).rejects.toThrow(/foreign key|violates/i);
      });

      it('should allow INSERT in its organization', async () => {
        const id = randomUUID();
        await expect(fixture.insert(maintenanceDb, { id, organizationId: organizationAId, createdBy: userAId })).resolves.not.toThrow();
        await maintenanceDb.execute(sql.raw(`DELETE FROM ${fixture.table} WHERE id = '${id}'`));
      });
    });

    // Every column identifying a channel below the organization carries the organization in its foreign key.
    type ChannelRow = TestEntityHierarchyPlan['seedChannelRows'][number];
    // Typed wide: with no channel below the organization the filter infers `never`.
    const subOrganizationTypes: ChannelRow['channelType'][] = appConfig.channelEntityTypes.filter((type) => type !== 'organization');

    /** A channel row of `channelType` under `organizationId`, with a plan that seeds its ancestors and then the row. */
    const channelOfType = (channelType: ChannelRow['channelType'], organizationId: string) => {
      const plan = buildTestEntityHierarchyPlan({ entityType: channelType, organizationId, makeChannelId: () => randomUUID() });
      const [parent] = plan.sqlChannelColumns;
      const row: ChannelRow = {
        channelType,
        id: randomUUID(),
        tableName: getTableName(entityTables[channelType]),
        parentChannelType: parent.channelType,
        parentId: parent.id,
        parentIdKey: parent.idKey,
        parentColumnName: parent.columnName,
        ancestorColumns: plan.sqlChannelColumns,
      };
      return { row, plan: { ...plan, seedChannelRows: [...plan.seedChannelRows, row] } };
    };

    // Per type, a channel of tenant B to attack with and a second channel of tenant A to move to.
    const channelPairs = new Map(
      subOrganizationTypes.map((type) => [type, { foreign: channelOfType(type, organizationBId), local: channelOfType(type, organizationAId) }]),
    );

    const insertRow = (table: string, values: Record<string, unknown>, db: Pick<typeof maintenanceDb, 'execute'> = maintenanceDb) =>
      db.execute(sql`
        INSERT INTO ${sql.raw(quoteIdent(table))} (${sql.join(
          Object.keys(values).map((name) => sql.raw(quoteIdent(name))),
          sql`, `,
        )})
        VALUES (${sql.join(
          Object.values(values).map((value) => sql`${value}`),
          sql`, `,
        )})
      `);

    interface ChannelReferenceCase {
      /** `<table>.<column>`. */
      name: string;
      table: string;
      column: string;
      foreignId: string;
      localId: string;
      /** Inserts a new row of tenant A whose column holds `channelId`. */
      insert: (channelId: string) => Promise<unknown>;
      /** The seeded row of tenant A a move rewrites and the id to restore; null where a trigger freezes the column. */
      moved: { rowId: string; channelId: string | null } | null;
    }

    /** The case of `column` on `table`; none for a column identifying the organization. */
    const referenceCase = (
      table: string,
      column: string,
      channelType: ChannelRow['channelType'],
      insert: ChannelReferenceCase['insert'],
      moved: ChannelReferenceCase['moved'],
    ): ChannelReferenceCase[] => {
      const pair = channelPairs.get(channelType);
      if (!pair) return [];
      return [{ name: `${table}.${column}`, table, column, foreignId: pair.foreign.row.id, localId: pair.local.row.id, insert, moved }];
    };

    const productCases = iterableRlsProducts.flatMap(([entityType, fixture]) =>
      fixture.plan.sqlChannelColumns.flatMap((column) => {
        const insert = async (channelId: string) => {
          // TS cannot verify a dynamically-built row against the union insert type.
          const row = buildInsertableProduct(entityType, {
            id: randomUUID(),
            createdBy: userAId,
            updatedBy: null,
            deletedBy: null,
            ...fixture.plan.channelIdColumns,
            [column.idKey]: channelId,
            seq: 0,
          }) as never;
          await maintenanceDb.insert(getEntityTable(entityType)).values(row);
        };
        return referenceCase(fixture.table, column.columnName, column.channelType, insert, { rowId: fixture.rowId, channelId: column.id });
      }),
    );

    const channelCases = [...channelPairs.values()].flatMap(({ local }) =>
      local.row.ancestorColumns.flatMap((column) => {
        const insert = (channelId: string) => {
          const ancestorColumns = local.row.ancestorColumns.map((ancestor) => (ancestor === column ? { ...ancestor, id: channelId } : ancestor));
          const seedChannelRows = [{ ...local.row, id: randomUUID(), ancestorColumns }];
          return seedEntityHierarchy({ ...local.plan, seedChannelRows }, userAId, 'rls-fk');
        };
        // No move: the immutability trigger freezes a channel's ancestor ids.
        return referenceCase(local.row.tableName, column.columnName, column.channelType, insert, null);
      }),
    );

    // Rows of tenant A; the immutability trigger freezes their membership channel columns: no case moves one.
    // Left out: `lti_resource_links`, which needs an installation; schema-verification checks its keys.
    const membershipChannelTables = [
      {
        table: 'memberships',
        row: (id: string) => ({
          id,
          channel_type: 'organization',
          channel_id: organizationAId,
          user_id: userBId,
          role: hierarchy.getLeastPrivilegedRole('organization'),
          created_by: userAId,
          display_order: 1,
          organization_id: organizationAId,
        }),
      },
      {
        table: 'invitations',
        row: (id: string) => ({
          id,
          channel_type: 'organization',
          channel_id: organizationAId,
          email: `${id}@rls.test`,
          role: hierarchy.getLeastPrivilegedRole('organization'),
          created_by: userAId,
          organization_id: organizationAId,
        }),
      },
      {
        table: 'lti_contexts',
        row: (id: string) => ({
          id,
          organization_id: organizationAId,
          issuer: 'https://rls.test',
          context_id: id,
          channel_type: 'organization',
          channel_id: organizationAId,
        }),
      },
    ];

    const membershipCases = subOrganizationTypes.flatMap((type) =>
      membershipChannelTables.flatMap(({ table, row }) => {
        const column = entityIdColumnName(type);
        const insert = (channelId: string) => insertRow(table, { ...row(randomUUID()), [column]: channelId });
        return referenceCase(table, column, type, insert, null);
      }),
    );

    // `channel_id` has no key of its own: a CHECK ties it to its channel type's id column, whose key holds the tenant.
    const channelIdCases = (channelType: ChannelRow['channelType'] | 'organization', localId: string, foreignId: string) =>
      membershipChannelTables.map(({ table, row }) => ({
        name: `${table} (${channelType})`,
        constraint: `${table}_channel_id_check`,
        insert: () =>
          insertRow(
            table,
            { ...row(randomUUID()), channel_type: channelType, [entityIdColumnName(channelType)]: localId, channel_id: foreignId },
            runtimeDb,
          ),
      }));
    const subOrganizationChannelIdCases = [...channelPairs].flatMap(([type, { foreign, local }]) =>
      channelIdCases(type, local.row.id, foreign.row.id),
    );

    it.each(channelIdCases('organization', organizationAId, organizationBId))(
      'must not insert, as runtime_role, a $name row of tenant A whose channel_id identifies a channel of tenant B',
      async ({ insert, constraint }) => {
        await expect(unwrapDrizzle(insert())).rejects.toMatchObject({ code: '23514', constraint });
      },
    );

    const channelReferenceCases = [...productCases, ...channelCases, ...membershipCases];
    const movableCases = channelReferenceCases.flatMap((reference) => (reference.moved ? [{ ...reference, moved: reference.moved }] : []));

    const moveTo = ({ table, column, moved }: (typeof movableCases)[number], channelId: string | null) =>
      maintenanceDb.execute(sql`UPDATE ${sql.raw(quoteIdent(table))} SET ${sql.raw(quoteIdent(column))} = ${channelId} WHERE id = ${moved.rowId}`);

    describe.skipIf(subOrganizationTypes.length === 0)('channel references', () => {
      beforeAll(async () => {
        if (!rolesAvailable || !requiredTablesAvailable) return;
        for (const { foreign, local } of channelPairs.values()) {
          await seedEntityHierarchy(foreign.plan, userBId, 'rls-fk-b');
          await seedEntityHierarchy(local.plan, userAId, 'rls-fk-a');
        }
      });

      afterAll(async () => {
        if (!rolesAvailable || !requiredTablesAvailable) return;
        await cleanupEntityHierarchy(maintenanceDb, ...[...channelPairs.values()].flatMap(({ foreign, local }) => [foreign.plan, local.plan]));
      });

      it.each(channelReferenceCases)(
        'must not insert a row of tenant A whose $name identifies a channel of tenant B',
        async ({ insert, foreignId }) => {
          await expect(unwrapDrizzle(insert(foreignId))).rejects.toThrow(/foreign key constraint/i);
        },
      );

      it.each(subOrganizationChannelIdCases)(
        'must not insert, as runtime_role, a $name row of tenant A whose channel_id identifies a channel of tenant B',
        async ({ insert, constraint }) => {
          await expect(unwrapDrizzle(insert())).rejects.toMatchObject({ code: '23514', constraint });
        },
      );

      it.each(movableCases)('must not move $name of a row of tenant A to a channel of tenant B', async (reference) => {
        await expect(unwrapDrizzle(moveTo(reference, reference.foreignId))).rejects.toThrow(/foreign key constraint/i);
      });

      it.each(movableCases)('moves $name to another channel of tenant A', async (reference) => {
        await expect(moveTo(reference, reference.localId)).resolves.not.toThrow();
        await moveTo(reference, reference.moved.channelId);
      });
    });
  });

  // Immutability triggers apply to every role.

  describe('Immutability triggers', () => {
    type ImmutableEntityCase = [tableName: string, column: string, entityType: string, rowId: string];

    const baseImmutableColumns = ['id', 'entity_type', 'created_at', 'created_by'];

    const seededChannelRowIdsByTable = new Map<string, string>([
      ['organizations', organizationAId],
      ...iterableRlsProducts.flatMap(([, fixture]) => fixture.plan.seedChannelRows.map((row) => [row.tableName, row.id] as const)),
    ]);

    // Only target rows this suite seeds; a channel adds the ids of the channels above it.
    const channelCases: ImmutableEntityCase[] = appConfig.channelEntityTypes.flatMap((entityType) => {
      const tableName = getTableName(entityTables[entityType as keyof typeof entityTables]);
      const rowId = seededChannelRowIdsByTable.get(tableName);
      if (!rowId) return [];
      const ancestorColumns = hierarchy.getOrderedAncestors(entityType).map(entityIdColumnName);
      return [...baseImmutableColumns, ...ancestorColumns].map((col): ImmutableEntityCase => [tableName, col, entityType, rowId]);
    });

    const seededProductRowIdsByTable = new Map<string, string>(iterableRlsProducts.map(([, fixture]) => [fixture.table, fixture.rowId]));

    // Product entities add organization_id.
    const orgProductCases: ImmutableEntityCase[] = appConfig.productEntityTypes.flatMap((entityType) => {
      const tableName = getTableName(entityTables[entityType as keyof typeof entityTables]);
      const rowId = seededProductRowIdsByTable.get(tableName);
      if (!rowId) return [];
      return [...baseImmutableColumns, 'organization_id'].map((col): ImmutableEntityCase => [tableName, col, entityType, rowId]);
    });

    const membershipCases: [string, string][] = membershipImmutableColumns.map((col) => ['memberships', col]);

    const allEntityCases = [...channelCases, ...orgProductCases];

    // Type-matched fake values so Postgres does not reject the cast before the trigger fires.
    const fakeValueForColumn = (column: string): string => {
      if (column === 'created_at') return "'2000-01-01T00:00:00Z'";
      if (column === 'entity_type') return "'hacked'";
      return "'00000000-0000-4000-a000-ffffffffffff'";
    };

    it.each(allEntityCases)('should reject %s.%s mutation (%s)', async (tableName, column, _entityType, rowId) => {
      await expect(
        unwrapDrizzle(
          maintenanceDb.execute(
            sql.raw(`UPDATE ${quoteIdent(tableName)} SET ${quoteIdent(column)} = ${fakeValueForColumn(column)} WHERE id = '${rowId}'`),
          ),
        ),
      ).rejects.toThrow(/immutable/i);
    });

    it.each(membershipCases)('should reject %s.%s mutation', async (tableName, column) => {
      const fakeValue = column === 'channel_type' ? "'hacked'" : "'00000000-0000-4000-a000-ffffffffffff'";
      await expect(unwrapDrizzle(maintenanceDb.execute(sql.raw(`UPDATE ${tableName} SET ${column} = ${fakeValue} WHERE 1=1`)))).rejects.toThrow(
        /immutable/i,
      );
    });

    it('should reject updates on append-only activities table', async () => {
      await expect(unwrapDrizzle(maintenanceDb.execute(sql.raw("UPDATE activities SET id = 'hacked' WHERE 1=1")))).rejects.toThrow(
        /append.only|immutable/i,
      );
    });

    it('should allow updating non-immutable columns', async () => {
      await expect(maintenanceDb.execute(sql`UPDATE organizations SET name = 'Updated Name' WHERE id = ${organizationAId}`)).resolves.not.toThrow();
      await maintenanceDb.execute(sql`UPDATE organizations SET name = 'RLS Org A' WHERE id = ${organizationAId}`);
    });

    // One case per rule kind of `columnRulesByTable`; the release verify asserts each table's trigger exists.
    describe('column rules outside the entity hierarchy', () => {
      const sessionId = randomUUID();
      const rejected = (statement: string) => expect(unwrapDrizzle(maintenanceDb.execute(sql.raw(statement)))).rejects.toThrow(/immutable/i);
      const accepted = (statement: string) => expect(maintenanceDb.execute(sql.raw(statement))).resolves.not.toThrow();

      beforeAll(async () => {
        await maintenanceDb.execute(sql`
          INSERT INTO sessions (id, secret_hash, user_id, auth_method, expires_at)
          VALUES (${sessionId}, 'rls-session-hash', ${userAId}, 'passkey', now() + interval '1 hour')
        `);
      });

      afterAll(async () => {
        await maintenanceDb.execute(sql`DELETE FROM sessions WHERE id = ${sessionId}`);
      });

      it("rejects a change of a tenant's kind, in either direction", async () => {
        await rejected(`UPDATE tenants SET kind = 'test' WHERE id = '${organizationAId}'`);
        await rejected(`UPDATE tenants SET kind = 'demo', expires_at = now() WHERE id = '${organizationAId}'`);
        await accepted(`UPDATE tenants SET status = status WHERE id = '${organizationAId}'`);
      });

      it('rejects a session moved to another account', async () => {
        await rejected(`UPDATE sessions SET user_id = '${userBId}' WHERE id = '${sessionId}'`);
      });

      it('lets an expiry move earlier and never later', async () => {
        await accepted(`UPDATE sessions SET expires_at = expires_at - interval '1 minute' WHERE id = '${sessionId}'`);
        await rejected(`UPDATE sessions SET expires_at = expires_at + interval '1 day' WHERE id = '${sessionId}'`);
      });

      it('lets a session be revoked once and never restored', async () => {
        await accepted(`UPDATE sessions SET revoked_at = now(), revocation_reason = 'sign_out' WHERE id = '${sessionId}'`);
        await rejected(`UPDATE sessions SET revoked_at = NULL, revocation_reason = NULL WHERE id = '${sessionId}'`);
        await rejected(`UPDATE sessions SET revoked_at = now() + interval '1 minute' WHERE id = '${sessionId}'`);
      });
    });

    describe('a product row that stores a file', () => {
      const fileId = randomUUID();
      const rejected = (statement: string) => expect(unwrapDrizzle(maintenanceDb.execute(sql.raw(statement)))).rejects.toThrow(/immutable/i);
      const accepted = (statement: string) => expect(maintenanceDb.execute(sql.raw(statement))).resolves.not.toThrow();
      const setKeys = (keys: Record<string, string>) => `UPDATE attachments SET keys = '${JSON.stringify(keys)}'::jsonb WHERE id = '${fileId}'`;

      beforeAll(async () => {
        // A copy of the seeded attachment whose file has not reached storage, numbered again by its insert, under a link code of its own.
        const local = JSON.stringify({ id: fileId, number: 0, link_code: '0000000000', keys: { original: '' } });
        await maintenanceDb.execute(sql`
          INSERT INTO attachments
          SELECT (jsonb_populate_record(a, ${local}::jsonb)).* FROM attachments a WHERE a.id = ${attachmentAId}
        `);
      });

      afterAll(async () => {
        await maintenanceDb.execute(sql`DELETE FROM attachments WHERE id = ${fileId}`);
      });

      it('lets a file reach storage and a variant join it, and keeps each stored key', async () => {
        await accepted(setKeys({ original: 'org/user/file' }));
        await accepted(setKeys({ original: 'org/user/file', thumbnail: 'org/user/thumbnail' }));
        await rejected(setKeys({ original: 'org/another/file', thumbnail: 'org/user/thumbnail' }));
        await rejected(setKeys({ original: 'org/user/file' }));
        await rejected(`UPDATE attachments SET bucket_name = 'another-bucket' WHERE id = '${fileId}'`);
      });

      it('lets another file take its place only in a write that moves the replace stamp later', async () => {
        const replaced = setKeys({ original: 'org/user/cropped' }).replace(' WHERE', ', file_replaced_at = now() WHERE');
        await accepted(replaced);
        await rejected(replaced.replace('cropped', 'again').replace('now()', "now() - interval '1 hour'"));
        await rejected(setKeys({ original: 'org/user/again' }));
        await rejected(`UPDATE attachments SET file_replaced_at = NULL WHERE id = '${fileId}'`);
      });

      it('keeps a tombstone', async () => {
        await accepted(`UPDATE attachments SET deleted_at = now() WHERE id = '${fileId}'`);
        await rejected(`UPDATE attachments SET deleted_at = NULL WHERE id = '${fileId}'`);
      });
    });
  });

  // Only the hourly job removes a tenant, as the owner: injected SQL in a request empties no tenant.
  describe('Tenant removal', () => {
    it('must not let runtime_role remove a tenant or its organization', async () => {
      const statements = [
        sql`SELECT delete_due_tenant(${organizationAId})`,
        sql`DELETE FROM organizations WHERE id = ${organizationAId}`,
        sql`DELETE FROM tenants WHERE id = ${organizationAId}`,
      ];
      for (const statement of statements) await expect(unwrapDrizzle(runtimeDb.execute(statement))).rejects.toThrow(/permission denied/);

      expect(getRows(await maintenanceDb.execute(sql`SELECT id FROM organizations WHERE id = ${organizationAId}`))).toHaveLength(1);
    });
  });

  // Only definer triggers write the deletion queue and number counters, fired by a write of `runtime_role`.
  // The release verify rejects `runtime_role` an insert or update of its own there.
  describe('Definer-fed tables', () => {
    const attachments = iterableRlsProducts.filter(([type]) => type === 'attachment');
    const numberedProducts = iterableRlsProducts.filter(([type]) => numberedProductTypes.includes(type));

    /** Deletes a test row as the owner, with the queue row its delete leaves. */
    const removeRow = async (table: string, id: string) => {
      await maintenanceDb.execute(sql.raw(`DELETE FROM ${table} WHERE id = '${id}'`));
      await maintenanceDb.execute(sql`DELETE FROM deleted_storage WHERE entity_id = ${id}`);
    };

    it.skipIf(attachments.length === 0)('queues an attachment the retention run deletes', async () => {
      const [, attachment] = attachments[0];
      const id = randomUUID();
      await attachment.insert(maintenanceDb, { id, organizationId: organizationAId, createdBy: userAId });
      await maintenanceDb.execute(sql`DELETE FROM attachments WHERE id = ${id}`);

      const queued = getRows(await maintenanceDb.execute(sql`SELECT organization_id FROM deleted_storage WHERE entity_id = ${id}`));
      await removeRow(attachment.table, id);
      expect(queued).toEqual([{ organization_id: organizationAId }]);
    });

    it.skipIf(attachments.length === 0)('queues the file an attachment gives up when `runtime_role` replaces it', async () => {
      const [, attachment] = attachments[0];
      const id = randomUUID();
      await attachment.insert(maintenanceDb, { id, organizationId: organizationAId, createdBy: userAId });
      await queryAsRuntimeRole(organizationAId, (tx) =>
        tx.execute(sql`UPDATE attachments SET keys = '{"original":"org/user/cropped"}'::jsonb, file_replaced_at = now() WHERE id = ${id}`),
      );

      const queued = getRows(await maintenanceDb.execute(sql`SELECT organization_id, replaced FROM deleted_storage WHERE entity_id = ${id}`));
      await removeRow(attachment.table, id);
      expect(queued).toEqual([{ organization_id: organizationAId, replaced: true }]);
    });

    it.skipIf(numberedProducts.length === 0)('numbers a row `runtime_role` inserts at 0', async () => {
      const [, numbered] = numberedProducts[0];
      const id = randomUUID();
      await asRuntimeRole(organizationAId, (tx) => numbered.insert(tx, { id, organizationId: organizationAId, createdBy: userAId }));

      const [row] = getRows<{ number: number }>(await maintenanceDb.execute(sql.raw(`SELECT number FROM ${numbered.table} WHERE id = '${id}'`)));
      await removeRow(numbered.table, id);
      expect(row.number).toBeGreaterThan(0);
    });
  });

  // A short link holds no tenant: `find_shared_row` is the one read of shared rows across tenants, and it returns rows for an exact code only.
  describe('Share lookup', () => {
    let code: string;
    const setShared = (shared: boolean) => maintenanceDb.execute(sql`UPDATE attachments SET shared = ${shared} WHERE id = ${attachmentAId}`);
    const found = async (presented: string) => getRows(await runtimeDb.execute(sql`SELECT * FROM find_shared_row(${presented})`));

    beforeAll(async () => {
      await setShared(true);
      const rows = getRows<{ link_code: string }>(await maintenanceDb.execute(sql`SELECT link_code FROM attachments WHERE id = ${attachmentAId}`));
      code = rows[0].link_code;
    });

    afterAll(async () => {
      await setShared(false);
    });

    it('returns organization, type and id alone for the exact code of a shared row, outside any tenant', async () => {
      expect(getRows(await runtimeDb.execute(sql`SELECT id FROM attachments WHERE link_code = ${code}`))).toEqual([]);
      expect(await found(code)).toEqual([{ organization_id: organizationAId, entity_type: 'attachment', id: attachmentAId }]);
    });

    it.each([
      ['a pattern', () => '%'],
      ['a prefix', () => code.slice(0, -1)],
      ['a pattern of its length', () => `${code.slice(0, -1)}_`],
      ['another case', () => code.toUpperCase()],
      ['no code', () => ''],
    ])('must not return a row for %s', async (_case, presented) => {
      expect(await found(presented())).toEqual([]);
    });

    it('must not return a row for the code of a row that is not shared', async () => {
      await setShared(false);
      expect(await found(code)).toEqual([]);
    });
  });

  // The fan-out reads product rows in a tenant transaction (`tenantReadById`), never on the maintenance connection.
  describe('Notification fan-out subject reads (worker path, runtime_role vs admin_role)', () => {
    let maintenanceRoleDb: NodePgDatabase;

    beforeAll(async () => {
      if (!rolesAvailable) return;
      maintenanceRoleDb = drizzle({ connection: { connectionString: testAdminRoleDatabaseUrl, connectionTimeoutMillis: 5_000 } });
    });

    it.skipIf(iterableRlsProducts.length === 0)('tenant-scoped runtime read matches the admin_role read and is empty without a tenant', async () => {
      if (!rolesAvailable) return;
      const [entityType, fixture] = iterableRlsProducts[0];
      const source: NotificationSource = { entityType, declaration: {} };
      const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

      // These handles carry no schema type, and findSubjectRows builds its queries from table objects alone.
      const asAdmin = await findSubjectRows(source, maintenanceRoleDb as unknown as DbOrTx, [fixture.rowId]);
      // So does the runtime login's transaction.
      const asRuntime = await queryAsRuntimeRole<{ id: string }>(organizationAId, (tx) =>
        findSubjectRows(source, tx as unknown as DbOrTx, [fixture.rowId]),
      );
      // And a transaction that sets no tenant.
      const withoutTenant = await queryWithoutChannel<{ id: string }>((tx) => findSubjectRows(source, tx as unknown as DbOrTx, [fixture.rowId]));

      expect(ids(asAdmin), 'admin_role must see the fixture row (owner bypass)').toEqual([fixture.rowId]);
      expect(ids(asRuntime), 'tenant-scoped runtime read must match the admin read').toEqual(ids(asAdmin));
      expect(withoutTenant, 'no tenant on the transaction must fail closed').toEqual([]);
    });
  });

  // Managed providers cannot give BYPASSRLS: `admin_role` bypasses RLS by owning the tables, which never force RLS.
  describe('CDC sequencing (admin_role as owner, RLS enabled and not forced)', () => {
    let maintenanceRoleDb: NodePgDatabase;

    beforeAll(async () => {
      if (!rolesAvailable) return;
      const ADMIN_ROLE_DB_URL = testAdminRoleDatabaseUrl;
      maintenanceRoleDb = drizzle({ connection: { connectionString: ADMIN_ROLE_DB_URL, connectionTimeoutMillis: 5_000 } });
    });

    it('admin_role owns every RLS table without forced RLS, and holds no BYPASSRLS attribute', async () => {
      const role = getRows<{ bypass: boolean }>(
        await maintenanceDb.execute(sql`SELECT rolbypassrls AS bypass FROM pg_roles WHERE rolname = 'admin_role'`),
      );
      expect(role[0]?.bypass, 'the suite must prove owner bypass, not the attribute').toBe(false);

      const blocked = getRows<{ relname: string }>(
        await maintenanceDb.execute(sql`
          SELECT relname FROM pg_class
          WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relrowsecurity
            AND (relforcerowsecurity OR pg_get_userbyid(relowner) <> 'admin_role')
        `),
      );
      expect(
        blocked.map((r) => r.relname),
        'RLS tables admin_role cannot bypass',
      ).toEqual([]);
    });

    it.skipIf(iterableRlsProducts.length === 0)('admin_role can UPDATE seq on a product row without a tenant set', async () => {
      const [, fixture] = iterableRlsProducts[0];
      const before = getRows<{ seq: string | number }>(
        await maintenanceRoleDb.execute(sql.raw(`SELECT seq FROM ${fixture.table} WHERE id = '${fixture.rowId}'`)),
      );
      expect(before, 'admin_role must see the product row (owner bypass)').toHaveLength(1);

      // node-pg returns a bigint column as a string.
      const newSeq = Number(before[0].seq ?? 0) + 1;
      const updateResult = await maintenanceRoleDb.execute(sql.raw(`UPDATE ${fixture.table} SET seq = ${newSeq} WHERE id = '${fixture.rowId}'`));

      expect((updateResult as { rowCount?: number }).rowCount, 'UPDATE must affect the row, not silently no-op').toBe(1);

      const after = getRows<{ seq: string | number }>(
        await maintenanceDb.execute(sql.raw(`SELECT seq FROM ${fixture.table} WHERE id = '${fixture.rowId}'`)),
      );
      expect(Number(after[0].seq)).toBe(newSeq);
    });
  });
});

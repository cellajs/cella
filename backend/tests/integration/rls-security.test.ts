import { randomUUID } from 'node:crypto';
import { eq, getColumns, getTableName, sql, TransactionRollbackError } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { appConfig, entityIdColumnName, hierarchy, type ProductEntityType, seenWindowMs } from 'shared';
import { numberedProductTypes } from 'shared/numbered-products';
import { buildTestEntityHierarchyPlan, type TestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { testAdminRoleDatabaseUrl, testRelayDatabaseUrl, testRuntimeDatabaseUrl } from 'shared/testing/test-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as adminDb, type DbOrTx } from '#/db/db';
import { membershipImmutableColumns } from '#/db/immutability-triggers';
import { tenantReadById } from '#/db/tenant-context';
import { buildInsertableProduct } from '#/mocks';
import { loadSubjectRows, type NotificationSource } from '#/modules/notification/notification-sources';
import { findUnseenCountsByUser } from '#/modules/seen/seen-queries';
import { entityTables, getEntityTable } from '#/tables';

// Deterministic ids so cleanup can target the rows.
const TEST_TENANT_A = 'rlsta1';
const TEST_TENANT_B = 'rlsta2';
/** A tenant id no row carries: whatever a statement touches under it belongs to another tenant. */
const TEST_TENANT_EMPTY = 'rlsta0';
const TEST_USER_A = '00000000-0000-4000-a000-000000000001';
const TEST_USER_B = '00000000-0000-4000-a000-000000000002';
const TEST_ORG_A = '00000000-0000-4000-a000-000000000003';
const TEST_ORG_B = '00000000-0000-4000-a000-000000000004';
const TEST_MEMBERSHIP_A = '00000000-0000-4000-a000-000000000006';
const TEST_MEMBERSHIP_B = '00000000-0000-4000-a000-000000000007';
const TEST_ATTACHMENT_A = '00000000-0000-4000-a000-00000000000e';
const TEST_ACTIVITY_A = 'rls-activity-001';

const RUNTIME_DB_URL = testRuntimeDatabaseUrl;
let runtimeDb: NodePgDatabase;

let rolesAvailable = false;
let requiredTablesAvailable = false;
/** Whether the seen_by table exists (partitioned; may be absent in a minimal test DB). */
let seenByAvailable = false;

const quoteIdent = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`;

async function seedEntityHierarchy(plan: TestEntityHierarchyPlan, tenantId: string, createdBy: string, slugPrefix: string) {
  for (const row of plan.seedChannelRows) {
    // Every ancestor id column is NOT NULL on channel tables, so insert all of them.
    const ancestorNames = sql.join(
      row.ancestorColumns.map((column) => sql.raw(quoteIdent(column.columnName))),
      sql`, `,
    );
    const ancestorValues = sql.join(
      row.ancestorColumns.map((column) => sql`${column.id}`),
      sql`, `,
    );
    await adminDb.execute(sql`
      INSERT INTO ${sql.raw(quoteIdent(row.tableName))}
        (id, tenant_id, entity_type, name, slug, created_by, ${ancestorNames})
      VALUES
        (${row.id}, ${tenantId}, ${row.channelType}, ${`RLS ${row.channelType}`}, ${`${slugPrefix}-${row.channelType}-${row.id.slice(0, 8)}`}, ${createdBy}, ${ancestorValues})
      ON CONFLICT (id) DO NOTHING
    `);
  }
}

async function cleanupEntityHierarchy(executor: Pick<typeof adminDb, 'execute'>, ...plans: TestEntityHierarchyPlan[]) {
  for (const row of plans.flatMap((plan) => plan.seedChannelRows).reverse()) {
    await executor.execute(sql`DELETE FROM ${sql.raw(quoteIdent(row.tableName))} WHERE id = ${row.id}`);
  }
}

/** Product entities are the RLS-subject tables: one tenant policy each. */
const rlsProductTypes = appConfig.productEntityTypes;

/**
 * Seed fixture backing one product entity's generic RLS tests. The row comes from the type's
 * registered mock ({@link buildInsertableProduct}); ancestors come from a hierarchy plan.
 */
interface RlsProductFixture {
  entityType: ProductEntityType;
  /** Table name, e.g. 'attachments'. */
  table: string;
  /** Pre-seeded representative row (tenant A / org A) used by update/CDC/unseen tests. */
  rowId: string;
  /** Original name of the representative row, for restore after update tests. */
  rowName: string;
  /** Deepest seeded ancestor, matching findUnseenCountsByUser's COALESCE attribution. */
  homeChannelId: string;
  plan: TestEntityHierarchyPlan;
  insert: (exec: NodePgDatabase | NodePgTx, p: { id: string; tenantId: string; createdBy: string }) => Promise<unknown>;
  /** Seed the representative row as admin/superuser; idempotent. */
  seed: () => Promise<void>;
  cleanup: () => Promise<void>;
}

// Attachment keeps a fixed id so the attachment-specific blocks can target it directly.
const rlsProductRowIds: Partial<Record<ProductEntityType, string>> = { attachment: TEST_ATTACHMENT_A };

const makeRlsProductFixture = (entityType: ProductEntityType): RlsProductFixture => {
  const table = getEntityTable(entityType);
  const rowId = rlsProductRowIds[entityType] ?? randomUUID();
  const rowName = `RLS ${entityType}`;
  const plan = buildTestEntityHierarchyPlan({ entityType, organizationId: TEST_ORG_A, makeChannelId: () => randomUUID() });
  // Deepest seeded ancestor is where unseen counts roll up (the org itself when org-homed).
  const homeChannelId = plan.sqlChannelColumns[0]?.id ?? TEST_ORG_A;

  const buildRow = (p: { id: string; tenantId: string; createdBy: string }, extra: Record<string, unknown> = {}) =>
    // TS cannot verify a dynamically-built row against the union insert type.
    buildInsertableProduct(entityType, {
      id: p.id,
      tenantId: p.tenantId,
      createdBy: p.createdBy,
      updatedBy: null,
      deletedBy: null,
      ...plan.channelIdColumns,
      // Recent so the unseen-count tests attribute it; the mock's createdAt is a random past date.
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      // findUnseenCountsByUser hides unpublished drafts, so publish draft-lifecycle rows.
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
      await adminDb
        .insert(table)
        .values(buildRow({ id: rowId, tenantId: TEST_TENANT_A, createdBy: TEST_USER_A }, { name: rowName }))
        .onConflictDoNothing();
    },
    cleanup: async () => {
      await adminDb.delete(table).where(eq(table.id, rowId));
    },
  };
};

/** Fixtures for every configured product entity; table existence is checked in `beforeAll`. */
const iterableRlsProducts = rlsProductTypes.map((t) => [t, makeRlsProductFixture(t)] as const);

/** RLS product fixtures whose table actually exists in the test DB (populated in beforeAll). */
let activeRlsProducts: { type: string; fixture: RlsProductFixture }[] = [];

async function checkRolesExist(): Promise<boolean> {
  const rows = getRows<{ exists: boolean }>(
    await adminDb.execute(sql`SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'runtime_role') as exists`),
  );
  return rows[0]?.exists === true;
}

async function tableExists(tableName: string): Promise<boolean> {
  const rows = getRows<{ exists: boolean }>(
    await adminDb.execute(sql`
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
  // Base entities present in every Cella app, app-specific product tables are checked per-fixture.
  const requiredTables = ['attachments', 'organizations', 'memberships'];
  const results = await Promise.all(requiredTables.map((tableName) => tableExists(tableName)));
  return results.every(Boolean);
}

/** Seed via adminDb (superuser) so RLS does not block the inserts. */
async function setupTestData() {
  await adminDb.execute(sql`
    INSERT INTO tenants (id, name, status, created_at, updated_at)
    VALUES
      (${TEST_TENANT_A}, 'RLS Test Tenant A', 'active', NOW(), NOW()),
      (${TEST_TENANT_B}, 'RLS Test Tenant B', 'active', NOW(), NOW())
    ON CONFLICT (id) DO NOTHING
  `);

  // users.id is a foreign key to actors.id, so the actor row comes first
  await adminDb.execute(sql`
    INSERT INTO actors (id, kind, created_at)
    VALUES (${TEST_USER_A}, 'user', NOW()), (${TEST_USER_B}, 'user', NOW())
    ON CONFLICT (id) DO NOTHING
  `);

  await adminDb.execute(sql`
    INSERT INTO users (id, entity_type, name, slug, email, created_at)
    VALUES
      (${TEST_USER_A}, 'user', 'RLS User A', ${`rls-user-a-${Date.now()}`}, ${`rls-a-${Date.now()}@test.com`}, NOW()),
      (${TEST_USER_B}, 'user', 'RLS User B', ${`rls-user-b-${Date.now()}`}, ${`rls-b-${Date.now()}@test.com`}, NOW())
    ON CONFLICT (id) DO NOTHING
  `);

  await adminDb.execute(sql`
    INSERT INTO organizations (id, entity_type, tenant_id, name, slug, created_by, created_at)
    VALUES
      (${TEST_ORG_A}, 'organization', ${TEST_TENANT_A}, 'RLS Org A', ${`rls-org-a-${Date.now()}`}, ${TEST_USER_A}, NOW()),
      (${TEST_ORG_B}, 'organization', ${TEST_TENANT_B}, 'RLS Org B', ${`rls-org-b-${Date.now()}`}, ${TEST_USER_B}, NOW())
    ON CONFLICT (id) DO NOTHING
  `);

  // Ancestor hierarchy below the org; a no-op for org-homed products.
  for (const { fixture } of activeRlsProducts) {
    await seedEntityHierarchy(fixture.plan, TEST_TENANT_A, TEST_USER_A, `rls-a-${Date.now()}`);
  }

  await adminDb.execute(sql`
    INSERT INTO memberships (id, tenant_id, channel_type, channel_id, user_id, role, created_by, display_order, organization_id)
    VALUES
      (${TEST_MEMBERSHIP_A}, ${TEST_TENANT_A}, 'organization', ${TEST_ORG_A}, ${TEST_USER_A}, 'admin', ${TEST_USER_A}, 1, ${TEST_ORG_A}),
      (${TEST_MEMBERSHIP_B}, ${TEST_TENANT_B}, 'organization', ${TEST_ORG_B}, ${TEST_USER_B}, 'admin', ${TEST_USER_B}, 1, ${TEST_ORG_B})
    ON CONFLICT (id) DO NOTHING
  `);

  for (const { fixture } of activeRlsProducts) {
    await fixture.seed();
  }

  // Activity row for the append-only trigger test; table_name is a plain varchar with no FK.
  const activityTable = activeRlsProducts[0]?.fixture.table ?? 'attachments';
  await adminDb.execute(sql`
    INSERT INTO activities (id, tenant_id, action, table_name, type, created_at)
    VALUES (${TEST_ACTIVITY_A}, ${TEST_TENANT_A}, 'create', ${activityTable}, 'entity', NOW())
    ON CONFLICT DO NOTHING
  `);
}

/** Reverse creation order, FKs require it. */
async function cleanupTestData() {
  await adminDb.execute(sql`DELETE FROM activities WHERE id = ${TEST_ACTIVITY_A}`);
  for (const { fixture } of activeRlsProducts) {
    await fixture.cleanup();
  }
  // One transaction: the organization-keeps-an-admin check is deferred to commit, when the organizations are gone too.
  await adminDb.transaction(async (tx) => {
    await tx.execute(sql`DELETE FROM memberships WHERE id IN (${TEST_MEMBERSHIP_A}, ${TEST_MEMBERSHIP_B})`);
    await cleanupEntityHierarchy(tx, ...activeRlsProducts.map(({ fixture }) => fixture.plan));
    await tx.execute(sql`DELETE FROM organizations WHERE id IN (${TEST_ORG_A}, ${TEST_ORG_B})`);
  });
  await adminDb.execute(sql`DELETE FROM users WHERE id IN (${TEST_USER_A}, ${TEST_USER_B})`);
  await adminDb.execute(sql`DELETE FROM actors WHERE id IN (${TEST_USER_A}, ${TEST_USER_B})`);
  await adminDb.execute(sql`DELETE FROM tenants WHERE id IN (${TEST_TENANT_A}, ${TEST_TENANT_B})`);
}

/** node-postgres returns QueryResult with .rows; PgAsyncDatabase may return array-like. */
function getRows<T = Record<string, unknown>>(result: any): T[] {
  if (Array.isArray(result)) return result;
  if (result?.rows && Array.isArray(result.rows)) return result.rows;
  return [];
}

/** Unwrap DrizzleQueryError to the PG error so trigger/constraint messages can be matched. */
const unwrapDrizzle = <T>(promise: Promise<T>) =>
  promise.catch((err) => {
    throw err.cause ?? err;
  });

/** Transaction type from NodePgDatabase, avoids `as unknown as` for tx ↔ db mismatch. */
type NodePgTx = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

/** Query as runtime_role with the RLS session variables set. */
async function queryAsRuntimeRole<T = Record<string, unknown>>(tenantId: string, queryFn: (tx: NodePgTx) => Promise<unknown>): Promise<T[]> {
  return runtimeDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
    const result = await queryFn(tx);
    return getRows<T>(result);
  });
}

/**
 * How many rows `statement` touches as runtime_role in a transaction that always rolls back.
 * @param tenantId - The tenant the transaction names; empty for none.
 */
async function rowsTouched(tenantId: string, statement: string): Promise<number> {
  let touched = Number.NaN;
  await runtimeDb
    .transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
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

/** Query as runtime_role with no session context: fail-closed reads must yield zero rows. */
async function queryWithoutChannel<T = Record<string, unknown>>(queryFn: (tx: NodePgTx) => Promise<unknown>): Promise<T[]> {
  return runtimeDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.tenant_id', '', true)`);
    const result = await queryFn(tx);
    return getRows<T>(result);
  });
}

describe('RLS Security Tests', () => {
  // The read transaction of code with no request behind it (CDC listeners, jobs): the app's own helper, not a copy.
  describe('tenantReadById', () => {
    it('sets the tenant context for the transaction only, with no deleted rows', async () => {
      const inside = await tenantReadById(TEST_TENANT_A, async (tx) =>
        getRows<{ tenant: string; deleted: string }>(
          await tx.execute(sql`
            SELECT current_setting('app.tenant_id', true) AS tenant,
                   current_setting('app.include_deleted', true) AS deleted
          `),
        ),
      );
      expect(inside[0]).toEqual({ tenant: TEST_TENANT_A, deleted: 'false' });

      // Transaction-scoped: the pooled connection carries no tenant into its next statement.
      const after = getRows<{ value: string | null }>(await adminDb.execute(sql`SELECT current_setting('app.tenant_id', true) AS value`));
      expect(after[0]?.value ?? '').toBe('');
    });

    it('refuses a write', async () => {
      await expect(
        unwrapDrizzle(
          tenantReadById(TEST_TENANT_A, (tx) =>
            tx.execute(sql`
              INSERT INTO tenants (id, name, status, created_at, updated_at)
              VALUES ('rls_read_test', 'Read Test', 'active', NOW(), NOW())
            `),
          ),
        ),
      ).rejects.toThrow(/read-only transaction/);
    });

    it('must not inline an id outside the id alphabet into the text that opens the transaction', async () => {
      let ran = false;
      const attempt = tenantReadById(`${TEST_TENANT_A}', true), set_config('app.tenant_id', '${TEST_TENANT_B}`, async () => {
        ran = true;
      });
      await expect(attempt).rejects.toThrow(/id alphabet/);
      expect(ran).toBe(false);
    });

    it('keeps a nested transaction a savepoint: its failure undoes its own work and keeps the tenant context', async () => {
      const after = await tenantReadById(TEST_TENANT_A, async (tx) => {
        await tx.execute(sql`SELECT set_config('app.probe', 'outer', true)`);
        await expect(
          tx.transaction(async (inner) => {
            await inner.execute(sql`SELECT set_config('app.probe', 'inner', true)`);
            throw new Error('inner failure');
          }),
        ).rejects.toThrow('inner failure');
        return getRows<{ probe: string; tenant: string }>(
          await tx.execute(sql`SELECT current_setting('app.probe', true) AS probe, current_setting('app.tenant_id', true) AS tenant`),
        );
      });
      expect(after[0]).toEqual({ probe: 'outer', tenant: TEST_TENANT_A });
    });

    it('returns the connection of a failed transaction to the pool', async () => {
      const pool = adminDb.$client;
      const poolMax = 'totalCount' in pool ? (pool.options.max ?? 10) : 10;
      for (let attempt = 0; attempt <= poolMax; attempt++) {
        await expect(tenantReadById(TEST_TENANT_A, () => Promise.reject(new Error('failed read')))).rejects.toThrow('failed read');
      }
      await expect(tenantReadById(TEST_TENANT_A, async () => 'served')).resolves.toBe('served');
    });
  });
});

// RLS policy verification over the runtime_role connection, which is subject to RLS.

/** Roles + base tables present. Checked at module load so the suite skips on a DB without RLS. */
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

    runtimeDb = drizzle({ connection: { connectionString: RUNTIME_DB_URL, connectionTimeoutMillis: 5_000 } });

    const rows = getRows<{ role: string }>(await runtimeDb.execute(sql`SELECT current_user as role`));
    expect(rows[0].role).toBe('runtime_role');

    activeRlsProducts = [];
    for (const [type, fixture] of iterableRlsProducts) {
      if (await tableExists(fixture.table)) activeRlsProducts.push({ type, fixture });
    }

    await setupTestData();

    // seen_by is partitioned and may be absent in a minimal test DB.
    seenByAvailable = await tableExists('seen_by');
  });

  afterAll(async () => {
    if (!rolesAvailable || !requiredTablesAvailable) return;
    await cleanupTestData();
  });

  // ---- Tenant-scoped attachment access (org isolation is app-layer; channel and membership tables carry no RLS,
  // which schema-verification checks in the catalog) ----

  describe('Tenant-scoped attachment access', () => {
    it('should deny access to attachments in another tenant', async () => {
      const rows = await queryAsRuntimeRole(TEST_TENANT_B, async (tx) => tx.execute(sql`SELECT id FROM attachments WHERE id = ${TEST_ATTACHMENT_A}`));
      expect(rows).toHaveLength(0);
    });

    it('should allow access to attachments within own tenant', async () => {
      const rows = await queryAsRuntimeRole<{ id: string }>(TEST_TENANT_A, async (tx) =>
        tx.execute(sql`SELECT id FROM attachments WHERE id = ${TEST_ATTACHMENT_A}`),
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe(TEST_ATTACHMENT_A);
    });

    it('should deny access to attachments without tenant context', async () => {
      const rows = await queryWithoutChannel(async (tx) => tx.execute(sql`SELECT id FROM attachments WHERE id = ${TEST_ATTACHMENT_A}`));
      expect(rows).toHaveLength(0);
    });
  });

  // ---- Unseen counts: entity-table read must run with tenant context (getUnseenCounts) ----

  describe('Unseen counts (seen-tracking RLS regression)', () => {
    // FORCE RLS makes context-less base reads return zero, so unseen reads need tenant context.
    type UnseenRow = { channelId: string; productType: string; unseenCount: number };
    const trackedProduct = iterableRlsProducts.find(([type]) => (appConfig.seenTrackedProductTypes as readonly string[]).includes(type));
    const [trackedType, trackedFixture] = trackedProduct ?? [undefined, undefined];
    const cutoff = () => new Date(Date.now() - seenWindowMs).toISOString();
    const countUnseen = (tx: NodePgTx) =>
      findUnseenCountsByUser({ var: { db: tx } } as Parameters<typeof findUnseenCountsByUser>[0], {
        userId: TEST_USER_A,
        channels: [{ id: trackedFixture?.homeChannelId ?? TEST_ORG_A, cutoff: cutoff() }],
        productTypes: appConfig.seenTrackedProductTypes,
        // The application's scope is open here: the tenant policy alone decides what counts.
        scopeWhereByType: Object.fromEntries(appConfig.seenTrackedProductTypes.map((type) => [type, sql`true`])),
      });

    it('counts in-window unseen entities under tenant context', async () => {
      if (!rolesAvailable || !requiredTablesAvailable || !seenByAvailable || !trackedFixture) return;
      const rows = await queryAsRuntimeRole<UnseenRow>(TEST_TENANT_A, countUnseen);
      const homeRow = rows.find((r) => r.channelId === trackedFixture.homeChannelId);
      expect(homeRow).toBeDefined();
      expect(homeRow?.productType).toBe(trackedType);
      expect(homeRow?.unseenCount).toBe(1);
    });

    it('returns zero without tenant context (RLS regression canary)', async () => {
      if (!rolesAvailable || !requiredTablesAvailable || !seenByAvailable || !trackedFixture) return;
      // Fails if getUnseenCounts drops back to a context-less baseDb read.
      const rows = await queryWithoutChannel<UnseenRow>(countUnseen);
      expect(rows).toHaveLength(0);
    });

    it('drops the count once the entity is marked seen', async () => {
      if (!rolesAvailable || !requiredTablesAvailable || !seenByAvailable || !trackedFixture) return;
      const seenId = '00000000-0000-4000-a000-0000000000a1';
      // `seen_by` is partitioned by `created_at`, so no unique arbiter on `(user_id, product_id)`.
      await adminDb.execute(sql`
        INSERT INTO seen_by (id, user_id, product_id, product_type, created_at)
        VALUES (${seenId}, ${TEST_USER_A}, ${trackedFixture.rowId}, ${trackedType}, NOW())
      `);
      try {
        const rows = await queryAsRuntimeRole<UnseenRow>(TEST_TENANT_A, countUnseen);
        expect(rows.find((r) => r.channelId === trackedFixture.homeChannelId)).toBeUndefined();
      } finally {
        await adminDb.execute(sql`DELETE FROM seen_by WHERE id = ${seenId}`);
      }
    });
  });

  // ---- Writes on RLS tables: inside the transaction's tenant, and nowhere without one ----

  describe('Writes on RLS tables', () => {
    describe.each(iterableRlsProducts)('%s', (_type, fixture) => {
      it('must not insert a row for another tenant', async () => {
        // `fixture.insert` returns no row: only the policy's check on the written row can refuse it.
        const insert = queryAsRuntimeRole(TEST_TENANT_A, async (tx) =>
          fixture.insert(tx, { id: randomUUID(), tenantId: TEST_TENANT_B, createdBy: TEST_USER_A }),
        );
        await expect(unwrapDrizzle(insert)).rejects.toThrow(/row-level security policy/);
      });

      it('must not insert a row without a tenant', async () => {
        const insert = queryWithoutChannel(async (tx) => fixture.insert(tx, { id: randomUUID(), tenantId: TEST_TENANT_A, createdBy: TEST_USER_A }));
        await expect(unwrapDrizzle(insert)).rejects.toThrow(/row-level security policy/);
      });

      it('must not reach another tenant with an UPDATE or DELETE that names no row', async () => {
        // No WHERE and no RETURNING: a statement that reads no column passes no read check, and the policy's own
        // expression alone scopes it. The seeded row of tenant A is what an unscoped statement would touch.
        expect(await rowsTouched(TEST_TENANT_EMPTY, `UPDATE ${fixture.table} SET name = 'Reached'`)).toBe(0);
        expect(await rowsTouched(TEST_TENANT_EMPTY, `DELETE FROM ${fixture.table}`)).toBe(0);
        expect(await rowsTouched('', `DELETE FROM ${fixture.table}`)).toBe(0);
      });

      it('should allow INSERT as runtime_role', async () => {
        const id = randomUUID();
        await queryAsRuntimeRole(TEST_TENANT_A, async (tx) => fixture.insert(tx, { id, tenantId: TEST_TENANT_A, createdBy: TEST_USER_A }));
        await adminDb.execute(sql.raw(`DELETE FROM ${fixture.table} WHERE id = '${id}'`));
      });

      it('should allow UPDATE as runtime_role, and the row changes', async () => {
        const updated = await queryAsRuntimeRole<{ id: string }>(TEST_TENANT_A, async (tx) =>
          tx.execute(sql.raw(`UPDATE ${fixture.table} SET name = 'Updated Row' WHERE id = '${fixture.rowId}' RETURNING id`)),
        );
        // A policy that leaves no row to update makes the statement a silent no-op, so the row count is the proof.
        expect(updated.map((r) => r.id)).toEqual([fixture.rowId]);
        const [row] = getRows<{ name: string }>(await adminDb.execute(sql.raw(`SELECT name FROM ${fixture.table} WHERE id = '${fixture.rowId}'`)));
        expect(row.name).toBe('Updated Row');
        await adminDb.execute(sql.raw(`UPDATE ${fixture.table} SET name = '${fixture.rowName}' WHERE id = '${fixture.rowId}'`));
      });

      it('should allow DELETE as runtime_role', async () => {
        const id = randomUUID();
        await fixture.insert(adminDb, { id, tenantId: TEST_TENANT_A, createdBy: TEST_USER_A });
        await queryAsRuntimeRole(TEST_TENANT_A, async (tx) => tx.execute(sql.raw(`DELETE FROM ${fixture.table} WHERE id = '${id}'`)));
        const rows = getRows(await adminDb.execute(sql.raw(`SELECT id FROM ${fixture.table} WHERE id = '${id}'`)));
        expect(rows).toHaveLength(0);
      });
    });

    it.skipIf(iterableRlsProducts.length === 0)('should allow inserting a yjs_document as runtime_role', async () => {
      const [entityType, fixture] = iterableRlsProducts[0];
      await queryAsRuntimeRole(TEST_TENANT_A, async (tx) =>
        tx.execute(sql`
          INSERT INTO yjs_documents (entity_type, entity_id, tenant_id, organization_id, state)
          VALUES (${entityType}, ${fixture.rowId}, ${TEST_TENANT_A}, ${TEST_ORG_A}, '\\x00')
          ON CONFLICT (entity_type, entity_id) DO NOTHING
        `),
      );
      await adminDb.execute(sql`DELETE FROM yjs_documents WHERE entity_id = ${fixture.rowId}`);
    });

    it.skipIf(iterableRlsProducts.length === 0)('must not insert a yjs_document for another tenant', async () => {
      const [entityType] = iterableRlsProducts[0];
      const entityId = randomUUID();
      const insert = queryAsRuntimeRole(TEST_TENANT_A, async (tx) =>
        tx.execute(sql`
          INSERT INTO yjs_documents (entity_type, entity_id, tenant_id, organization_id, state)
          VALUES (${entityType}, ${entityId}, ${TEST_TENANT_B}, ${TEST_ORG_B}, '\\x00')
        `),
      );
      await expect(unwrapDrizzle(insert)).rejects.toThrow(/row-level security policy/);
    });
  });

  // ---- Composite FK violation (tenant_id must match organization's tenant_id) ----

  describe('Composite foreign key enforcement', () => {
    describe.each(iterableRlsProducts)('%s', (_type, fixture) => {
      it('should reject INSERT with mismatched tenant_id / organization_id', async () => {
        await expect(unwrapDrizzle(fixture.insert(adminDb, { id: randomUUID(), tenantId: TEST_TENANT_B, createdBy: TEST_USER_A }))).rejects.toThrow(
          /foreign key|violates/i,
        );
      });

      it('should allow INSERT with matching tenant_id / organization_id', async () => {
        const id = randomUUID();
        await expect(fixture.insert(adminDb, { id, tenantId: TEST_TENANT_A, createdBy: TEST_USER_A })).resolves.not.toThrow();
        await adminDb.execute(sql.raw(`DELETE FROM ${fixture.table} WHERE id = '${id}'`));
      });
    });

    // Every column naming a channel below the organization carries the tenant in its key. The cases come from the
    // hierarchy: product ancestors, a channel's own ancestors and the membership channel columns.
    type ChannelRow = TestEntityHierarchyPlan['seedChannelRows'][number];
    // Typed wide: with no channel below the organization the filter infers `never`.
    const subOrganizationTypes: ChannelRow['channelType'][] = appConfig.channelEntityTypes.filter((type) => type !== 'organization');

    /** A channel of `channelType` under `organizationId`: its row, and a plan that seeds its ancestors and then the row. */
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
      subOrganizationTypes.map((type) => [type, { foreign: channelOfType(type, TEST_ORG_B), local: channelOfType(type, TEST_ORG_A) }]),
    );

    const insertRow = (table: string, values: Record<string, unknown>, db: Pick<typeof adminDb, 'execute'> = adminDb) =>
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
      /** `<table>.<column>`, for the titles. */
      name: string;
      table: string;
      column: string;
      foreignId: string;
      localId: string;
      /** Inserts a new row of tenant A whose column names `channelId`. */
      insert: (channelId: string) => Promise<unknown>;
      /** The seeded row of tenant A a move rewrites and the id to restore; null where a trigger freezes the column. */
      moved: { rowId: string; channelId: string | null } | null;
    }

    /** The case of `column` on `table`; none for a column naming the organization. */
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
            tenantId: TEST_TENANT_A,
            createdBy: TEST_USER_A,
            updatedBy: null,
            deletedBy: null,
            ...fixture.plan.channelIdColumns,
            [column.idKey]: channelId,
            seq: 0,
          }) as never;
          await adminDb.insert(getEntityTable(entityType)).values(row);
        };
        return referenceCase(fixture.table, column.columnName, column.channelType, insert, { rowId: fixture.rowId, channelId: column.id });
      }),
    );

    const channelCases = [...channelPairs.values()].flatMap(({ local }) =>
      local.row.ancestorColumns.flatMap((column) => {
        const insert = (channelId: string) => {
          const ancestorColumns = local.row.ancestorColumns.map((ancestor) => (ancestor === column ? { ...ancestor, id: channelId } : ancestor));
          const seedChannelRows = [{ ...local.row, id: randomUUID(), ancestorColumns }];
          return seedEntityHierarchy({ ...local.plan, seedChannelRows }, TEST_TENANT_A, TEST_USER_A, 'rls-fk');
        };
        return referenceCase(local.row.tableName, column.columnName, column.channelType, insert, { rowId: local.row.id, channelId: column.id });
      }),
    );

    // The tables with membership channel columns, each as a row of tenant A; lti_resource_links needs an installation,
    // and schema-verification checks its keys. The immutability trigger freezes the columns on all three, so none moves.
    const membershipChannelTables = [
      {
        table: 'memberships',
        row: (id: string) => ({
          id,
          tenant_id: TEST_TENANT_A,
          channel_type: 'organization',
          channel_id: TEST_ORG_A,
          user_id: TEST_USER_B,
          role: hierarchy.getLeastPrivilegedRole('organization'),
          created_by: TEST_USER_A,
          display_order: 1,
          organization_id: TEST_ORG_A,
        }),
      },
      {
        table: 'invitations',
        row: (id: string) => ({
          id,
          tenant_id: TEST_TENANT_A,
          channel_type: 'organization',
          channel_id: TEST_ORG_A,
          email: `${id}@rls.test`,
          role: hierarchy.getLeastPrivilegedRole('organization'),
          created_by: TEST_USER_A,
          organization_id: TEST_ORG_A,
        }),
      },
      {
        table: 'lti_contexts',
        row: (id: string) => ({
          id,
          tenant_id: TEST_TENANT_A,
          organization_id: TEST_ORG_A,
          issuer: 'https://rls.test',
          context_id: id,
          channel_type: 'organization',
          channel_id: TEST_ORG_A,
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

    // `channel_id` has no key of its own: a CHECK ties it to the id column of its channel type, whose key holds the tenant.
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

    it.each(channelIdCases('organization', TEST_ORG_A, TEST_ORG_B))(
      'must not insert, as runtime_role, a $name row of tenant A whose channel_id names a channel of tenant B',
      async ({ insert, constraint }) => {
        await expect(unwrapDrizzle(insert())).rejects.toMatchObject({ code: '23514', constraint });
      },
    );

    const channelReferenceCases = [...productCases, ...channelCases, ...membershipCases];
    const movableCases = channelReferenceCases.flatMap((reference) => (reference.moved ? [{ ...reference, moved: reference.moved }] : []));

    const moveTo = ({ table, column, moved }: (typeof movableCases)[number], channelId: string | null) =>
      adminDb.execute(sql`UPDATE ${sql.raw(quoteIdent(table))} SET ${sql.raw(quoteIdent(column))} = ${channelId} WHERE id = ${moved.rowId}`);

    describe.skipIf(subOrganizationTypes.length === 0)('channel references', () => {
      beforeAll(async () => {
        if (!rolesAvailable || !requiredTablesAvailable) return;
        for (const { foreign, local } of channelPairs.values()) {
          await seedEntityHierarchy(foreign.plan, TEST_TENANT_B, TEST_USER_B, 'rls-fk-b');
          await seedEntityHierarchy(local.plan, TEST_TENANT_A, TEST_USER_A, 'rls-fk-a');
        }
      });

      afterAll(async () => {
        if (!rolesAvailable || !requiredTablesAvailable) return;
        await cleanupEntityHierarchy(adminDb, ...[...channelPairs.values()].flatMap(({ foreign, local }) => [foreign.plan, local.plan]));
      });

      it.each(channelReferenceCases)('must not insert a row of tenant A whose $name names a channel of tenant B', async ({ insert, foreignId }) => {
        await expect(unwrapDrizzle(insert(foreignId))).rejects.toThrow(/foreign key constraint/i);
      });

      it.each(subOrganizationChannelIdCases)(
        'must not insert, as runtime_role, a $name row of tenant A whose channel_id names a channel of tenant B',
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

  // ---- Immutability triggers (apply regardless of role) ----

  describe('Immutability triggers', () => {
    type ImmutableEntityCase = [tableName: string, column: string, entityType: string, rowId: string];

    const baseImmutableColumns = ['id', 'tenant_id', 'entity_type', 'created_at', 'created_by'];

    const seededChannelRowIdsByTable = new Map<string, string>([
      ['organizations', TEST_ORG_A],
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

    // Product entities add organization_id. Only target rows this suite seeds.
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
      if (column === 'entity_type' || column === 'tenant_id') return "'hacked'";
      // uuid columns: id, created_by, organization_id
      return "'00000000-0000-4000-a000-ffffffffffff'";
    };

    it.each(allEntityCases)('should reject %s.%s mutation (%s)', async (tableName, column, _entityType, rowId) => {
      await expect(
        unwrapDrizzle(
          adminDb.execute(sql.raw(`UPDATE ${quoteIdent(tableName)} SET ${quoteIdent(column)} = ${fakeValueForColumn(column)} WHERE id = '${rowId}'`)),
        ),
      ).rejects.toThrow(/immutable/i);
    });

    it.each(membershipCases)('should reject %s.%s mutation', async (tableName, column) => {
      const fakeValue = ['tenant_id', 'channel_type'].includes(column) ? "'hacked'" : "'00000000-0000-4000-a000-ffffffffffff'";
      await expect(unwrapDrizzle(adminDb.execute(sql.raw(`UPDATE ${tableName} SET ${column} = ${fakeValue} WHERE 1=1`)))).rejects.toThrow(
        /immutable/i,
      );
    });

    it('should reject updates on append-only activities table', async () => {
      await expect(unwrapDrizzle(adminDb.execute(sql.raw("UPDATE activities SET id = 'hacked' WHERE 1=1")))).rejects.toThrow(
        /append.only|immutable/i,
      );
    });

    it('should allow updating non-immutable columns', async () => {
      await expect(adminDb.execute(sql`UPDATE organizations SET name = 'Updated Name' WHERE id = ${TEST_ORG_A}`)).resolves.not.toThrow();
      await adminDb.execute(sql`UPDATE organizations SET name = 'RLS Org A' WHERE id = ${TEST_ORG_A}`);
    });

    // One case per rule kind of `columnRulesByTable`; the migration's verify block asserts each table's trigger exists.
    describe('column rules outside the entity hierarchy', () => {
      const sessionId = randomUUID();
      const refused = (statement: string) => expect(unwrapDrizzle(adminDb.execute(sql.raw(statement)))).rejects.toThrow(/immutable/i);
      const accepted = (statement: string) => expect(adminDb.execute(sql.raw(statement))).resolves.not.toThrow();

      beforeAll(async () => {
        await adminDb.execute(sql`
          INSERT INTO sessions (id, secret_hash, user_id, auth_strategy, expires_at)
          VALUES (${sessionId}, 'rls-session-hash', ${TEST_USER_A}, 'passkey', now() + interval '1 hour')
        `);
      });

      afterAll(async () => {
        await adminDb.execute(sql`DELETE FROM sessions WHERE id = ${sessionId}`);
      });

      it("refuses a change of a tenant's kind, in either direction", async () => {
        await refused(`UPDATE tenants SET kind = 'test' WHERE id = '${TEST_TENANT_A}'`);
        await refused(`UPDATE tenants SET kind = 'demo', expires_at = now() WHERE id = '${TEST_TENANT_A}'`);
        await accepted(`UPDATE tenants SET name = name WHERE id = '${TEST_TENANT_A}'`);
      });

      it('refuses a session moved to another account', async () => {
        await refused(`UPDATE sessions SET user_id = '${TEST_USER_B}' WHERE id = '${sessionId}'`);
      });

      it('lets an expiry move earlier and never later', async () => {
        await accepted(`UPDATE sessions SET expires_at = expires_at - interval '1 minute' WHERE id = '${sessionId}'`);
        await refused(`UPDATE sessions SET expires_at = expires_at + interval '1 day' WHERE id = '${sessionId}'`);
      });

      it('lets a session be revoked once and never restored', async () => {
        await accepted(`UPDATE sessions SET revoked_at = now(), revocation_reason = 'sign_out' WHERE id = '${sessionId}'`);
        await refused(`UPDATE sessions SET revoked_at = NULL, revocation_reason = NULL WHERE id = '${sessionId}'`);
        await refused(`UPDATE sessions SET revoked_at = now() + interval '1 minute' WHERE id = '${sessionId}'`);
      });
    });

    describe('a product row that stores a file', () => {
      const fileId = randomUUID();
      const refused = (statement: string) => expect(unwrapDrizzle(adminDb.execute(sql.raw(statement)))).rejects.toThrow(/immutable/i);
      const accepted = (statement: string) => expect(adminDb.execute(sql.raw(statement))).resolves.not.toThrow();
      const setKeys = (keys: Record<string, string>) => `UPDATE attachments SET keys = '${JSON.stringify(keys)}'::jsonb WHERE id = '${fileId}'`;

      beforeAll(async () => {
        // A copy of the seeded attachment whose file has not reached storage, numbered again by its insert.
        const local = JSON.stringify({ id: fileId, number: 0, keys: { original: '' } });
        await adminDb.execute(sql`
          INSERT INTO attachments
          SELECT (jsonb_populate_record(a, ${local}::jsonb)).* FROM attachments a WHERE a.id = ${TEST_ATTACHMENT_A}
        `);
      });

      afterAll(async () => {
        await adminDb.execute(sql`DELETE FROM attachments WHERE id = ${fileId}`);
      });

      it('lets a file reach storage and a variant join it, and keeps each stored key', async () => {
        await accepted(setKeys({ original: 'org/user/file' }));
        await accepted(setKeys({ original: 'org/user/file', thumbnail: 'org/user/thumbnail' }));
        await refused(setKeys({ original: 'org/another/file', thumbnail: 'org/user/thumbnail' }));
        await refused(setKeys({ original: 'org/user/file' }));
        await refused(`UPDATE attachments SET bucket_name = 'another-bucket' WHERE id = '${fileId}'`);
      });

      it('keeps a tombstone', async () => {
        await accepted(`UPDATE attachments SET deleted_at = now() WHERE id = '${fileId}'`);
        await refused(`UPDATE attachments SET deleted_at = NULL WHERE id = '${fileId}'`);
      });
    });
  });

  // A tenant and its organization go only through `remove_due_tenant`: a lost WHERE or injected SQL empties no tenant.
  describe('Tenant removal', () => {
    it.each(['organizations', 'tenants'])('must not delete from %s as runtime_role', async (tableName) => {
      await expect(unwrapDrizzle(runtimeDb.execute(sql.raw(`DELETE FROM ${tableName} WHERE false`)))).rejects.toMatchObject({ code: '42501' });
    });

    it('must not remove a tenant that is not due through remove_due_tenant', async () => {
      const rows = getRows<{ removed: boolean }>(await runtimeDb.execute(sql`SELECT remove_due_tenant(${TEST_TENANT_A}) AS removed`));

      expect(rows[0]?.removed).toBe(false);
      expect(getRows(await adminDb.execute(sql`SELECT id FROM organizations WHERE id = ${TEST_ORG_A}`))).toHaveLength(1);
    });
  });

  // The deletion queue and the number counters take rows only from their definer triggers: a forged queue row would have
  // the hourly purge delete an organization's files, and a forged counter would repeat or skip numbers.
  describe('Definer-fed tables', () => {
    const attachments = iterableRlsProducts.filter(([type]) => type === 'attachment');
    const numberedProducts = iterableRlsProducts.filter(([type]) => numberedProductTypes.includes(type));

    /** Deletes a test row as the owner, with the queue row its delete leaves. */
    const removeRow = async (table: string, id: string) => {
      await adminDb.execute(sql.raw(`DELETE FROM ${table} WHERE id = '${id}'`));
      await adminDb.execute(sql`DELETE FROM deleted_storage WHERE entity_id = ${id}`);
    };

    it.each([
      [
        'deleted_storage',
        sql`INSERT INTO deleted_storage (entity_type, entity_id, tenant_id, organization_id) VALUES ('organization', ${TEST_ORG_A}, ${TEST_TENANT_A}, ${TEST_ORG_A})`,
      ],
      [
        'product_numbering',
        sql`INSERT INTO product_numbering (tenant_id, organization_id, channel_id, product_type) VALUES (${TEST_TENANT_A}, ${TEST_ORG_A}, ${TEST_ORG_A}, ${appConfig.productEntityTypes[0]})`,
      ],
    ])('must not write %s as runtime_role', async (_tableName, statement) => {
      await expect(unwrapDrizzle(runtimeDb.execute(statement))).rejects.toMatchObject({ code: '42501' });
    });

    it.skipIf(attachments.length === 0)('queues an attachment the runtime role deletes in its tenant', async () => {
      const [, attachment] = attachments[0];
      const id = randomUUID();
      await attachment.insert(adminDb, { id, tenantId: TEST_TENANT_A, createdBy: TEST_USER_A });
      await queryAsRuntimeRole(TEST_TENANT_A, (tx) => tx.execute(sql`DELETE FROM attachments WHERE id = ${id}`));

      const queued = getRows(await adminDb.execute(sql`SELECT tenant_id, organization_id FROM deleted_storage WHERE entity_id = ${id}`));
      await removeRow(attachment.table, id);
      expect(queued).toEqual([{ tenant_id: TEST_TENANT_A, organization_id: TEST_ORG_A }]);
    });

    it.skipIf(numberedProducts.length === 0)('numbers a row the runtime role inserts at 0', async () => {
      const [, numbered] = numberedProducts[0];
      const id = randomUUID();
      await queryAsRuntimeRole(TEST_TENANT_A, (tx) => numbered.insert(tx, { id, tenantId: TEST_TENANT_A, createdBy: TEST_USER_A }));

      const [row] = getRows<{ number: number }>(await adminDb.execute(sql.raw(`SELECT number FROM ${numbered.table} WHERE id = '${id}'`)));
      await removeRow(numbered.table, id);
      expect(row.number).toBeGreaterThan(0);
    });
  });

  // A share's short link names no tenant: `find_shared_row` is the one read across tenants, and it answers ids for an
  // exact code, never for a pattern, a prefix or a row without one.
  describe('Share lookup', () => {
    const code = '7rls9share2x';

    beforeAll(async () => {
      await adminDb.execute(sql`UPDATE attachments SET share_code = ${code}, shared = true WHERE id = ${TEST_ATTACHMENT_A}`);
    });

    afterAll(async () => {
      await adminDb.execute(sql`UPDATE attachments SET share_code = NULL, shared = false WHERE id = ${TEST_ATTACHMENT_A}`);
    });

    it('answers tenant, type and id alone for the exact code, outside any tenant', async () => {
      expect(getRows(await runtimeDb.execute(sql`SELECT id FROM attachments WHERE share_code = ${code}`))).toEqual([]);
      const rows = getRows(await runtimeDb.execute(sql`SELECT * FROM find_shared_row(${code})`));
      expect(rows).toEqual([{ tenant_id: TEST_TENANT_A, entity_type: 'attachment', id: TEST_ATTACHMENT_A }]);
    });

    it.each([
      ['a pattern', '%'],
      ['a prefix', code.slice(0, -1)],
      ['a pattern of its length', `${code.slice(0, -1)}_`],
      ['another case', code.toUpperCase()],
      ['no code', ''],
    ])('must not answer %s', async (_case, presented) => {
      expect(getRows(await runtimeDb.execute(sql`SELECT * FROM find_shared_row(${presented})`))).toEqual([]);
    });
  });

  // The Yjs relay logs in as yjs_role: whoever takes over the relay's connection grants no role and joins no channel.
  describe('Relay login', () => {
    let relayDb: NodePgDatabase;

    beforeAll(() => {
      relayDb = drizzle({ connection: { connectionString: testRelayDatabaseUrl, connectionTimeoutMillis: 5_000 } });
    });

    it.each([
      ['memberships', sql`UPDATE memberships SET role = role WHERE false`],
      ['system_roles', sql`INSERT INTO system_roles (id, user_id, role) VALUES (${randomUUID()}, ${TEST_USER_A}, 'admin')`],
    ])('must not write %s as yjs_role', async (_tableName, statement) => {
      await expect(unwrapDrizzle(relayDb.execute(statement))).rejects.toMatchObject({ code: '42501' });
    });
  });

  // The notification fan-out is a worker path off the activity bus: it reads product rows on a tenant-scoped runtime
  // transaction (tenantReadById), never on the admin connection. This pins that the runtime read sees exactly the rows
  // admin_role sees everything as the table owner (RLS enabled, not forced), and nothing without tenant context, so the fan-out can never notify from a partial view.
  describe('Notification fan-out subject reads (worker path, runtime_role vs admin_role)', () => {
    let adminRoleDb: NodePgDatabase;

    beforeAll(async () => {
      if (!rolesAvailable) return;
      adminRoleDb = drizzle({ connection: { connectionString: testAdminRoleDatabaseUrl, connectionTimeoutMillis: 5_000 } });
    });

    it.skipIf(iterableRlsProducts.length === 0)('tenant-scoped runtime read matches the admin_role read and is empty without context', async () => {
      if (!rolesAvailable) return;
      const [entityType, fixture] = iterableRlsProducts[0];
      const source: NotificationSource = { entityType, declaration: {} };
      const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

      const asAdmin = await loadSubjectRows(source, adminRoleDb as unknown as DbOrTx, [fixture.rowId]);
      const asRuntime = await queryAsRuntimeRole<{ id: string }>(TEST_TENANT_A, (tx) =>
        loadSubjectRows(source, tx as unknown as DbOrTx, [fixture.rowId]),
      );
      const withoutContext = await queryWithoutChannel<{ id: string }>((tx) => loadSubjectRows(source, tx as unknown as DbOrTx, [fixture.rowId]));

      expect(ids(asAdmin), 'admin_role must see the fixture row (owner bypass)').toEqual([fixture.rowId]);
      expect(ids(asRuntime), 'tenant-scoped runtime read must match the admin read').toEqual(ids(asAdmin));
      expect(withoutContext, 'no tenant context must fail closed').toEqual([]);
    });
  });

  // CDC stamps seq as `admin_role` with no tenant context. The role has no BYPASSRLS (managed providers
  // cannot grant it); it bypasses because it owns the RLS tables and RLS is never forced.
  describe('CDC seq stamping (admin_role as owner, RLS enabled and not forced)', () => {
    let adminRoleDb: NodePgDatabase;

    beforeAll(async () => {
      if (!rolesAvailable) return;
      const ADMIN_ROLE_DB_URL = testAdminRoleDatabaseUrl;
      adminRoleDb = drizzle({ connection: { connectionString: ADMIN_ROLE_DB_URL, connectionTimeoutMillis: 5_000 } });
    });

    it('admin_role owns every RLS table without forced RLS, and holds no BYPASSRLS attribute', async () => {
      const role = getRows<{ bypass: boolean }>(await adminDb.execute(sql`SELECT rolbypassrls AS bypass FROM pg_roles WHERE rolname = 'admin_role'`));
      expect(role[0]?.bypass, 'the suite must prove owner bypass, not the attribute').toBe(false);

      const blocked = getRows<{ relname: string }>(
        await adminDb.execute(sql`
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

    it.skipIf(iterableRlsProducts.length === 0)('admin_role can UPDATE seq on a product row without tenant context', async () => {
      const [, fixture] = iterableRlsProducts[0];
      const before = getRows<{ seq: string | number }>(
        await adminRoleDb.execute(sql.raw(`SELECT seq FROM ${fixture.table} WHERE id = '${fixture.rowId}'`)),
      );
      expect(before, 'admin_role must see the product row (owner bypass)').toHaveLength(1);

      // bigint columns come back as strings from node-pg; coerce
      const newSeq = Number(before[0].seq ?? 0) + 1;
      const updateResult = await adminRoleDb.execute(sql.raw(`UPDATE ${fixture.table} SET seq = ${newSeq} WHERE id = '${fixture.rowId}'`));

      expect((updateResult as { rowCount?: number }).rowCount, 'UPDATE must affect the row, not silently no-op').toBe(1);

      const after = getRows<{ seq: string | number }>(
        await adminDb.execute(sql.raw(`SELECT seq FROM ${fixture.table} WHERE id = '${fixture.rowId}'`)),
      );
      expect(Number(after[0].seq)).toBe(newSeq);
    });
  });
});

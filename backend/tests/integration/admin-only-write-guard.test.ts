// review:unreviewed

import { randomUUID } from 'node:crypto';
import { type SQL, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { testRuntimeDatabaseUrl } from 'shared/testing/test-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as maintenanceDb } from '#/db/db';
import { allAdminOnlyWriteTables } from '#/db/immutability-triggers';
import { runtimePrivilegesSql } from '../../scripts/db/runtime-privileges';

const testUserId = '00000000-0000-4000-b000-0000000000f1';
const testRoleRowId = '00000000-0000-4000-b000-0000000000f2';
const testActivityId = 'write-guard-activity-001';

const guardedTables = allAdminOnlyWriteTables.map(({ tableName }) => tableName);
const historyTables = guardedTables.filter((tableName) => tableName !== 'system_roles');

/** Return the PostgreSQL cause so tests distinguish trigger rejection from privilege rejection. */
async function rejectionMessage(run: Promise<unknown>): Promise<string> {
  const error = await run.then(
    () => null,
    (e: unknown) => e,
  );
  if (!error) throw new Error('expected the write to be rejected, but it succeeded');
  const { cause } = error as { cause?: unknown };
  return String(cause ?? error);
}

/** A role no migration names, like a login a provider adds. */
const otherLogin = 'write_guard_probe_login';

function asOtherLogin(statement: SQL) {
  return maintenanceDb.transaction(async (tx) => {
    await tx.execute(
      sql.raw(
        `CREATE ROLE ${otherLogin}; GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON system_roles TO ${otherLogin}; SET LOCAL ROLE ${otherLogin}`,
      ),
    );
    await tx.execute(statement);
    tx.rollback();
  });
}

let runtimePool: pg.Pool | undefined;
let runtimeDb: NodePgDatabase;

// The gate checks database reachability only: a missing trigger must fail the suite.
const guardSuiteReady = await (async () => {
  try {
    // Give every privilege, like a `permission=all` reconcile: a missing privilege rejects the write before the trigger runs.
    await maintenanceDb.execute(sql`GRANT USAGE ON SCHEMA public TO runtime_role`);
    for (const tableName of guardedTables)
      await maintenanceDb.execute(sql.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${tableName} TO runtime_role`));
    await maintenanceDb.execute(sql`GRANT SELECT, INSERT, UPDATE, DELETE ON users TO runtime_role`);

    runtimePool = new pg.Pool({ connectionString: testRuntimeDatabaseUrl, max: 2 });
    await runtimePool.query('SELECT 1');
    runtimeDb = drizzle({ client: runtimePool });
    return true;
  } catch {
    await runtimePool?.end().catch(() => {});
    runtimePool = undefined;
    return false;
  }
})();

afterAll(async () => {
  if (runtimePool) {
    // Resets the privileges to what a release gives.
    await runtimePrivilegesSql(maintenanceDb)
      .then((grants) => maintenanceDb.execute(sql.raw(grants)))
      .catch(() => {});
    await runtimePool.end().catch(() => {});
  }
  await maintenanceDb.execute(sql`DELETE FROM activities WHERE id = ${testActivityId}`).catch(() => {});
  // Cascades to users
  await maintenanceDb.execute(sql`DELETE FROM actors WHERE id = ${testUserId}`).catch(() => {});
});

// Runtime writes stay blocked with every privilege given; runtime reads and the owner's `ON DELETE CASCADE` still work.
(guardSuiteReady ? describe : describe.skip)('admin-only write guard', () => {
  beforeAll(async () => {
    await maintenanceDb.execute(sql`DELETE FROM actors WHERE id = ${testUserId}`);
    // users.id is a foreign key to actors.id, so the actor row comes first
    await maintenanceDb.execute(sql`INSERT INTO actors (id, kind, created_at) VALUES (${testUserId}, 'user', now())`);
    await maintenanceDb.execute(sql`
      INSERT INTO users (id, entity_type, name, slug, email, created_at)
      VALUES (${testUserId}, 'user', 'Guard Probe', ${`guard-${randomUUID().slice(0, 8)}`}, ${`guard-${randomUUID().slice(0, 8)}@example.com`}, now())
    `);
    await maintenanceDb.execute(sql`
      INSERT INTO system_roles (id, user_id, role) VALUES (${testRoleRowId}, ${testUserId}, 'admin')
    `);
    // The maintenance connection still writes the history: this insert is the positive control.
    await maintenanceDb.execute(sql`
      INSERT INTO activities (id, action, table_name, type, created_at)
      VALUES (${testActivityId}, 'create', 'write_guard_probe', 'entity', now())
      ON CONFLICT DO NOTHING
    `);
  });

  it('lets runtime_role read system_roles', async () => {
    const result = await runtimeDb.execute<{ role: string }>(sql`SELECT role FROM system_roles WHERE user_id = ${testUserId}`);
    expect(result.rows).toHaveLength(1);
  });

  it('blocks runtime_role from inserting a system role, even with the privilege given', async () => {
    const message = await rejectionMessage(
      runtimeDb.execute(sql`
        INSERT INTO system_roles (id, user_id, role)
        VALUES (${randomUUID()}, ${testUserId}, 'admin')
      `),
    );
    expect(message).toMatch(/not writable by runtime_role/);
  });

  it('blocks runtime_role from updating a system role, even with the privilege given', async () => {
    const message = await rejectionMessage(runtimeDb.execute(sql`UPDATE system_roles SET role = 'admin' WHERE user_id = ${testUserId}`));
    expect(message).toMatch(/not writable by runtime_role/);
  });

  it('blocks runtime_role from deleting a system role, even with the privilege given', async () => {
    const message = await rejectionMessage(runtimeDb.execute(sql`DELETE FROM system_roles WHERE user_id = ${testUserId}`));
    expect(message).toMatch(/not writable by runtime_role/);

    const survived = await maintenanceDb.execute<Record<string, unknown>>(sql`SELECT 1 FROM system_roles WHERE user_id = ${testUserId}`);
    expect(survived.rows).toHaveLength(1);
  });

  // A row trigger fires before any NOT NULL check: one `DEFAULT VALUES` insert probes every table.
  it.each(historyTables)('blocks runtime_role from inserting into %s, even with the privilege given', async (tableName) => {
    const message = await rejectionMessage(runtimeDb.execute(sql.raw(`INSERT INTO ${tableName} DEFAULT VALUES`)));
    expect(message).toMatch(/not writable by runtime_role/);
  });

  it('blocks runtime_role from deleting an activity, even with the privilege given', async () => {
    const message = await rejectionMessage(runtimeDb.execute(sql`DELETE FROM activities WHERE id = ${testActivityId}`));
    expect(message).toMatch(/not writable by runtime_role/);

    const survived = await maintenanceDb.execute<Record<string, unknown>>(sql`SELECT 1 FROM activities WHERE id = ${testActivityId}`);
    expect(survived.rows).toHaveLength(1);
  });

  it('blocks a login that is not the owner from inserting a system role, whatever its privileges', async () => {
    const message = await rejectionMessage(
      asOtherLogin(sql`INSERT INTO system_roles (id, user_id, role) VALUES (${randomUUID()}, ${testUserId}, 'admin')`),
    );
    expect(message).toMatch(`not writable by ${otherLogin}`);
  });

  it('blocks a TRUNCATE of system_roles by a login that is not the owner, whatever its privileges', async () => {
    const message = await rejectionMessage(asOtherLogin(sql`TRUNCATE system_roles`));
    expect(message).toMatch(`not writable by ${otherLogin}`);
  });

  it('lets the owner write without being a superuser, as the CDC worker does', async () => {
    const update = maintenanceDb.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE admin_role`);
      await tx.execute(sql`UPDATE system_roles SET role = 'admin' WHERE user_id = ${testUserId}`);
    });
    await expect(update).resolves.toBeUndefined();
  });

  it('still lets the maintenance connection write system_roles (seeds must work)', async () => {
    await expect(maintenanceDb.execute(sql`UPDATE system_roles SET role = 'admin' WHERE user_id = ${testUserId}`)).resolves.toBeDefined();
  });

  it('does not break the ON DELETE CASCADE from users', async () => {
    // The cascade runs as the table owner: if the guard fired, no user holding a system role could be deleted.
    await expect(runtimeDb.execute(sql`DELETE FROM users WHERE id = ${testUserId}`)).resolves.toBeDefined();

    const orphaned = await maintenanceDb.execute<Record<string, unknown>>(sql`SELECT 1 FROM system_roles WHERE user_id = ${testUserId}`);
    expect(orphaned.rows).toHaveLength(0);
  });
});

// review:unreviewed

import { sql } from 'drizzle-orm';
import pc from 'picocolors';
import { getMaintenanceDb } from '#/db/db';
import { env } from '#/env';
import { durationSuffix, timestamp } from '#/utils/console';

/**
 * Idempotent login setup for development: a deployed database's logins are the provider's users, made by the deploy engine.
 * @param runtimePassword The password of `runtime_role`, from `DATABASE_URL`; `yjs_role` and `admin_role` take it too.
 */
function buildCreateRolesSql(runtimePassword: string): string {
  const escSql = (s: string) => s.replace(/'/g, "''");

  return `
DO $$
BEGIN
-- runtime_role: Normal authenticated requests, subject to RLS
IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'runtime_role') THEN
  CREATE ROLE runtime_role WITH LOGIN PASSWORD '${escSql(runtimePassword)}';
  RAISE NOTICE 'Created role runtime_role';
ELSE
  ALTER ROLE runtime_role WITH PASSWORD '${escSql(runtimePassword)}';
END IF;

-- yjs_role: the Yjs relay, subject to RLS on the tables the migrations give it privileges on.
IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yjs_role') THEN
  CREATE ROLE yjs_role WITH LOGIN PASSWORD '${escSql(runtimePassword)}';
  RAISE NOTICE 'Created role yjs_role';
END IF;

-- admin_role: Migrations, seeds, system admin, CDC.
-- Needs REPLICATION (for the CDC slot). It bypasses RLS as the owner of every RLS table (RLS is
-- enabled, never forced), so BYPASSRLS is deliberately not requested: managed providers such as
-- Scaleway cannot give it and dev should mirror that shape.
IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'admin_role') THEN
  CREATE ROLE admin_role WITH LOGIN REPLICATION PASSWORD '${escSql(runtimePassword)}';
  RAISE NOTICE 'Created role admin_role';
ELSE
  ALTER ROLE admin_role WITH REPLICATION PASSWORD '${escSql(runtimePassword)}';
END IF;

-- Grant schema access
GRANT USAGE ON SCHEMA public TO runtime_role, yjs_role;
GRANT ALL ON SCHEMA public TO admin_role;

-- Grant role membership to current user so migrations can ALTER TABLE ... OWNER TO admin_role
BEGIN
  GRANT runtime_role TO CURRENT_USER;
  GRANT admin_role TO CURRENT_USER;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not grant roles to current user (may already be granted or not supported)';
END;

END $$;
`;
}

/** Schema privileges and login memberships in a database whose server holds the logins: the provider's users, or local ones. */
function buildEnsureGrantsSql(): string {
  return `
DO $$
BEGIN
-- Grant schema access (idempotent)
GRANT USAGE ON SCHEMA public TO runtime_role, yjs_role;
GRANT ALL ON SCHEMA public TO admin_role;

-- Grant role membership to current user so migrations can ALTER TABLE ... OWNER TO admin_role
BEGIN
  GRANT runtime_role TO CURRENT_USER;
  GRANT admin_role TO CURRENT_USER;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not grant roles to current user (may already be granted or not supported)';
END;

END $$;
`;
}

const requiredRoles = ['runtime_role', 'admin_role', 'yjs_role'] as const;

/** The required logins the database lacks. */
async function missingRoles(): Promise<string[]> {
  const { rows } = await getMaintenanceDb('login setup').execute<{ rolname: string }>(
    sql.raw(`SELECT rolname FROM pg_roles WHERE rolname IN ('${requiredRoles.join("','")}')`),
  );
  return requiredRoles.filter((role) => !rows.some((row) => row.rolname === role));
}

/** True when the maintenance connection logs in as an application login, which means the logins are the provider's users. */
async function isRoleManagedExternally(): Promise<boolean> {
  const result = await getMaintenanceDb('login setup').execute<{ cu: string }>(sql.raw('SELECT CURRENT_USER AS cu'));
  const currentUser = result.rows[0].cu;
  return requiredRoles.includes(currentUser as (typeof requiredRoles)[number]);
}

/**
 * Makes the three logins of a local database. A deployed database's are the provider's users, which a release neither
 * creates nor alters: one made over SQL gets no right to connect there.
 * @throws When a deployed database lacks a login: the deploy engine's `infra apply` makes it.
 */
export async function createDbRoles() {
  const startedAt = performance.now();
  const migrationDb = getMaintenanceDb('login setup');
  const missing = await missingRoles();

  if (await isRoleManagedExternally()) {
    if (missing.length > 0)
      throw new Error(`${pc.red('✖')} The database has no ${missing.join(', ')}: \`infra apply\` makes the logins, then deploy again`);
    console.info(`${timestamp()} ${pc.green('✔')} All logins exist (externally managed), ensuring privileges`);
    await migrationDb.execute(sql.raw(buildEnsureGrantsSql()));
    return;
  }

  // The logins belong to the server and the schema privileges to each database: another database of the server needs them too.
  if (missing.length === 0) {
    await migrationDb.execute(sql.raw(buildEnsureGrantsSql()));
    console.info(`${timestamp()} ${pc.green('✔')} All logins exist, privileges ensured`);
    return;
  }

  const createRolesSql = buildCreateRolesSql(decodeURIComponent(new URL(env.DATABASE_URL).password));

  try {
    await migrationDb.execute(sql.raw(createRolesSql));
    console.info(`${pc.green('✔')} Database logins configured${durationSuffix(startedAt)}`);
  } catch (error) {
    throw new Error(`${pc.red('✖')} Failed to set up logins: ${error}`);
  }
}

import { sql } from 'drizzle-orm';
import pc from 'picocolors';
import { appConfig } from 'shared';
import { getAdminDb } from '#/db/db';
import { env } from '#/env';
import { durationSuffix, timestamp } from '#/utils/console';

/**
 * Parse username and password from a PostgreSQL connection string.
 * Supports both `postgres://user:pass@host/db` and `postgresql://user:pass@host/db`.
 */
function parseCredentials(connectionString: string): { username: string; password: string } {
  const url = new URL(connectionString);
  return {
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
}

/**
 * Build idempotent SQL to create roles with passwords from connection strings.
 * Development only; production roles are Scaleway-managed users.
 */
function buildCreateRolesSql(runtimePassword: string, adminPassword: string): string {
  // Escape single quotes for SQL injection safety.
  const escSql = (s: string) => s.replace(/'/g, "''");

  return `
DO $$
BEGIN
-- Check if we can create roles
IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'pg_database_owner') THEN
  RAISE NOTICE 'Role management not available - skipping.';
  RETURN;
END IF;

-- runtime_role: Normal authenticated requests, subject to RLS
IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'runtime_role') THEN
  CREATE ROLE runtime_role WITH LOGIN PASSWORD '${escSql(runtimePassword)}';
  RAISE NOTICE 'Created role runtime_role';
ELSE
  ALTER ROLE runtime_role WITH PASSWORD '${escSql(runtimePassword)}';
END IF;

-- admin_role: Migrations, seeds, system admin, CDC worker.
-- Needs REPLICATION (for the CDC slot). It bypasses RLS as the owner of every RLS table (RLS is
-- enabled, never forced), so BYPASSRLS is deliberately not requested: managed providers such as
-- Scaleway cannot grant it and dev should mirror that shape.
-- Try with REPLICATION first; fall back without it on managed providers that forbid the attribute.
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'admin_role') THEN
    CREATE ROLE admin_role WITH LOGIN REPLICATION PASSWORD '${escSql(adminPassword)}';
    RAISE NOTICE 'Created role admin_role with REPLICATION';
  ELSE
    ALTER ROLE admin_role WITH REPLICATION PASSWORD '${escSql(adminPassword)}';
  END IF;
EXCEPTION WHEN OTHERS THEN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'admin_role') THEN
    CREATE ROLE admin_role WITH LOGIN PASSWORD '${escSql(adminPassword)}';
    RAISE NOTICE 'Created role admin_role without REPLICATION (managed provider)';
  ELSE
    ALTER ROLE admin_role WITH PASSWORD '${escSql(adminPassword)}';
  END IF;
END;

-- Grant schema access
GRANT USAGE ON SCHEMA public TO runtime_role;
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

/**
 * Build SQL to ensure schema grants and role memberships are in place.
 * Used in production when roles already exist as Scaleway-managed users.
 */
function buildEnsureGrantsSql(): string {
  return `
DO $$
BEGIN
-- Grant schema access (idempotent)
GRANT USAGE ON SCHEMA public TO runtime_role;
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

const requiredRoles = ['runtime_role', 'admin_role'] as const;

/**
 * Creates the Yjs relay's login, `yjs_role`, when it is missing, and sets its password when one is given. The admin
 * connection makes it in SQL, no provider manages it, and the migrations grant it the relay's table map. A role that
 * exists and gets no password is left alone: no catalog write on a hot reload.
 * @param password - From `DATABASE_YJS_ROLE_PASSWORD`; outside a deployed mode it falls back to the runtime role's.
 * @throws In a deployed mode without a password: the relay could not log in.
 */
async function ensureRelayRole(password: string | undefined): Promise<void> {
  const db = getAdminDb('role setup');
  const { rows } = await db.execute<{ found: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yjs_role') AS found`);
  if (rows[0].found && !password) return;

  const rolePassword = password ?? (appConfig.isDeployed ? undefined : parseCredentials(env.DATABASE_URL).password);
  if (!rolePassword)
    throw new Error(`${pc.red('✖')} DATABASE_YJS_ROLE_PASSWORD is required in ${appConfig.mode} to create the relay's login, yjs_role`);
  await db.execute(sql.raw(`${rows[0].found ? 'ALTER' : 'CREATE'} ROLE yjs_role WITH LOGIN PASSWORD '${rolePassword.replace(/'/g, "''")}'`));
  await db.execute(sql`GRANT USAGE ON SCHEMA public TO yjs_role`);
}

/**
 * Fast read-only check: do all required roles already exist?
 * Returns true if setup can be skipped (avoids catalog writes on hot-reload).
 */
async function rolesExist(): Promise<boolean> {
  const result = await getAdminDb('role setup').execute<{ cnt: number }>(
    sql.raw(`SELECT COUNT(*)::int AS cnt FROM pg_roles WHERE rolname IN ('${requiredRoles.join("','")}')`),
  );
  return result.rows[0].cnt === requiredRoles.length;
}

/**
 * Check if the current database user is one of the application roles.
 * If so, roles are Scaleway-managed and we only need to ensure grants.
 */
async function isRoleManagedExternally(): Promise<boolean> {
  const result = await getAdminDb('role setup').execute<{ cu: string }>(sql.raw('SELECT CURRENT_USER AS cu'));
  const currentUser = result.rows[0].cu;
  return requiredRoles.includes(currentUser as (typeof requiredRoles)[number]);
}

export async function createDbRoles() {
  const startedAt = performance.now();
  const migrationDb = getAdminDb('role setup');

  // If we're connected as one of the application roles, they're managed externally
  // (e.g., Scaleway-managed users). Only ensure grants are in place.
  if (await isRoleManagedExternally()) {
    if (await rolesExist()) {
      console.info(`${timestamp()} ${pc.green('✔')} All roles exist (externally managed), ensuring grants`);
      await migrationDb.execute(sql.raw(buildEnsureGrantsSql()));
      await ensureRelayRole(env.DATABASE_YJS_ROLE_PASSWORD);
      return;
    }
  }

  // Quick pre-check: skip entirely when all roles already exist (common on hot-reload)
  if (await rolesExist()) {
    await ensureRelayRole(env.DATABASE_YJS_ROLE_PASSWORD);
    console.info(`${timestamp()} ${pc.green('✔')} All roles exist, skipping`);
    return;
  }

  // Extract passwords from connection strings
  const runtime = parseCredentials(env.DATABASE_URL);

  // For admin_role in dev, use a dedicated env var or fall back to same password as runtime
  const adminPassword = env.DATABASE_ADMIN_ROLE_PASSWORD ?? runtime.password;

  const createRolesSql = buildCreateRolesSql(runtime.password, adminPassword);

  try {
    await migrationDb.execute(sql.raw(createRolesSql));
    await ensureRelayRole(env.DATABASE_YJS_ROLE_PASSWORD);
    console.info(`${pc.green('✔')} Database roles configured${durationSuffix(startedAt)}`);
  } catch (error) {
    throw new Error(`${pc.red('✖')} Failed to setup roles: ${error}`);
  }
}

// To run directly: tsx scripts/db/create-db-roles.ts

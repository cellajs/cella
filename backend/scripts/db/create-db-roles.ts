import { sql } from 'drizzle-orm';
import pc from 'picocolors';
import { getAdminDb } from '#/db/db';
import { env } from '#/env';
import { durationSuffix, timestamp } from '#/utils/console';

function parseCredentials(connectionString: string): { username: string; password: string } {
  const url = new URL(connectionString);
  return {
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
}

/** Idempotent role setup for development: a deployed database's logins are the provider's users, made by the deploy engine. */
function buildCreateRolesSql(runtimePassword: string, adminPassword: string): string {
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

-- yjs_role: the Yjs relay, subject to RLS on the tables the migrations grant it. It takes the runtime role's password.
IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yjs_role') THEN
  CREATE ROLE yjs_role WITH LOGIN PASSWORD '${escSql(runtimePassword)}';
  RAISE NOTICE 'Created role yjs_role';
END IF;

-- admin_role: Migrations, seeds, system admin, CDC.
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

/** Schema grants and role memberships in a database whose server holds the roles: the provider's users, or local ones. */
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

/** The required roles the database lacks. */
async function missingRoles(): Promise<string[]> {
  const { rows } = await getAdminDb('role setup').execute<{ rolname: string }>(
    sql.raw(`SELECT rolname FROM pg_roles WHERE rolname IN ('${requiredRoles.join("','")}')`),
  );
  return requiredRoles.filter((role) => !rows.some((row) => row.rolname === role));
}

/** True when the admin connection logs in as an application role, which means the roles are the provider's users. */
async function isRoleManagedExternally(): Promise<boolean> {
  const result = await getAdminDb('role setup').execute<{ cu: string }>(sql.raw('SELECT CURRENT_USER AS cu'));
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
  const migrationDb = getAdminDb('role setup');
  const missing = await missingRoles();

  if (await isRoleManagedExternally()) {
    if (missing.length > 0)
      throw new Error(`${pc.red('✖')} The database has no ${missing.join(', ')}: \`infra apply\` makes the logins, then deploy again`);
    console.info(`${timestamp()} ${pc.green('✔')} All roles exist (externally managed), ensuring grants`);
    await migrationDb.execute(sql.raw(buildEnsureGrantsSql()));
    return;
  }

  // The roles belong to the server and the schema grants to each database: another database of the server needs them too.
  if (missing.length === 0) {
    await migrationDb.execute(sql.raw(buildEnsureGrantsSql()));
    console.info(`${timestamp()} ${pc.green('✔')} All roles exist, grants ensured`);
    return;
  }

  const runtime = parseCredentials(env.DATABASE_URL);

  const adminPassword = env.DATABASE_ADMIN_ROLE_PASSWORD ?? runtime.password;

  const createRolesSql = buildCreateRolesSql(runtime.password, adminPassword);

  try {
    await migrationDb.execute(sql.raw(createRolesSql));
    console.info(`${pc.green('✔')} Database roles configured${durationSuffix(startedAt)}`);
  } catch (error) {
    throw new Error(`${pc.red('✖')} Failed to setup roles: ${error}`);
  }
}

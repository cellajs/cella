// review:unreviewed

import { sql } from 'drizzle-orm';
import { escapeLiteral } from 'pg';
import pc from 'picocolors';
import { getMaintenanceDb } from '#/db/db';
import { env } from '#/env';
import { durationSuffix, timestamp } from '#/utils/console';

const requiredRoles = ['runtime_role', 'admin_role', 'yjs_role'] as const;

/** The attributes of each local login beside its password. */
const localLoginAttributes: Record<(typeof requiredRoles)[number], string> = {
  // Normal authenticated requests, subject to RLS.
  runtime_role: 'LOGIN',
  // The Yjs relay, subject to RLS on the tables the release gives it privileges on.
  yjs_role: 'LOGIN',
  // Migrations, seeds, system admin and CDC; REPLICATION for the CDC slot. As the owner of every RLS table (enabled, never
  // forced) it passes the policies without BYPASSRLS, which managed providers such as Scaleway cannot give and dev mirrors.
  admin_role: 'LOGIN REPLICATION',
};

/** Schema privileges in a database whose server holds the logins: the provider's users, or local ones. */
const schemaPrivilegesSql = 'GRANT USAGE ON SCHEMA public TO runtime_role, yjs_role; GRANT ALL ON SCHEMA public TO admin_role;';

/**
 * Creates each local login the server lacks and sets every login's password, at each run.
 * @param password The password of `runtime_role`, from `DATABASE_URL`; `yjs_role` and `admin_role` take it too.
 */
const localLoginsSql = (missing: readonly string[], password: string): string =>
  requiredRoles
    .map(
      (role) => `${missing.includes(role) ? 'CREATE' : 'ALTER'} ROLE ${role} WITH ${localLoginAttributes[role]} PASSWORD ${escapeLiteral(password)};`,
    )
    .join('\n');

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
  return requiredRoles.some((role) => role === currentUser);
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
    await migrationDb.execute(sql.raw(schemaPrivilegesSql));
    return;
  }

  // The logins belong to the server and the schema privileges to each database: another database of the server needs them too.
  const loginsSql = localLoginsSql(missing, decodeURIComponent(new URL(env.DATABASE_URL).password));
  try {
    await migrationDb.execute(sql.raw(`${loginsSql}\n${schemaPrivilegesSql}`));
  } catch (error) {
    throw new Error(`${pc.red('✖')} Failed to set up logins: ${error}`);
  }
  console.info(`${timestamp()} ${pc.green('✔')} Database logins configured${durationSuffix(startedAt)}`);
}

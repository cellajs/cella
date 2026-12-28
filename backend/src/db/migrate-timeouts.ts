// review:unreviewed

import { sql } from 'drizzle-orm';
import type { DB, SessionTimeouts } from '#/db/create-pg-connection';

/**
 * Migration session timeouts: app transactions hold a lock for milliseconds, and every statement on a table queues
 * behind a DDL that waits for one. A lock still held after `lockMs` fails the deploy, and the release that serves keeps serving.
 * Both stay below `composeWaitTimeoutSeconds` in cella-cli: a stuck migration fails with a database error.
 */
export const migrateSessionTimeouts: SessionTimeouts = { lockMs: 5_000, statementMs: 120_000 };

/**
 * `transaction_timeout` of a release's one transaction (`migrateDatabase`), which holds every lock its statements took until
 * it ends. It leaves a minute of the 240 s `composeWaitTimeoutSeconds` in cella-cli to the boot, the logins and the job store.
 */
export const migrateTransactionMs = 180_000;

/**
 * Describes the other sessions with an open transaction: one of them holds the lock a timed-out migration waited for.
 * Query text is never included: it can carry literals into the boot diagnostics.
 * @returns One line per session, oldest first, at most ten.
 */
export async function describeOpenTransactions(db: DB): Promise<string[]> {
  const result = await db.execute<{
    pid: number;
    usename: string | null;
    application_name: string | null;
    client_addr: string | null;
    state: string | null;
    wait_event_type: string | null;
    xact_seconds: number | null;
  }>(sql`
    SELECT pid, usename, application_name, client_addr::text AS client_addr, state, wait_event_type,
      floor(extract(epoch FROM now() - xact_start))::int AS xact_seconds
    FROM pg_stat_activity
    WHERE datname = current_database() AND pid <> pg_backend_pid() AND xact_start IS NOT NULL
    ORDER BY xact_start
    LIMIT 10
  `);
  return result.rows.map(
    (row) =>
      `pid=${row.pid} role=${row.usename ?? '?'} app=${row.application_name || '-'} client=${row.client_addr ?? 'local'} ` +
      `state=${row.state ?? '?'}${row.wait_event_type ? ` waiting=${row.wait_event_type}` : ''} transaction age=${row.xact_seconds ?? '?'}s`,
  );
}

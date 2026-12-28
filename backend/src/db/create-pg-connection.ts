// review:unreviewed

import { context, type Span, SpanKind, trace } from '@opentelemetry/api';
import { DefaultLogger, type Logger, sql } from 'drizzle-orm';
import {
  type NodePgClient,
  type NodePgDatabase,
  NodePgSession,
  NodePgTransaction,
  nodePgCodecs,
  drizzle as pgDrizzle,
} from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Pool } from 'pg';
import { appConfig } from 'shared';
import type { LocalDatabaseRole } from 'shared/local-database';
import { verifiedPostgresConnection } from 'shared/service/postgres-tls';
import { isPool } from 'shared/telemetry/pool-metrics';
import { dbSpanNames, transactionAttributes } from 'shared/telemetry/tracing';
import { DriverClient, type DriverClientConfig } from '#/db/driver-client';

// CDC and the Yjs relay import this: it imports no `#/env` and opens no pool at module load.

/** A drizzle client on a node-postgres pool. */
export interface DB extends NodePgDatabase {
  $client: NodePgClient;
}

type TxOf<D extends { transaction: (...args: never[]) => unknown }> = Parameters<Parameters<D['transaction']>[0]>[0];

/** A transaction of a `DB`, as its `transaction()` callback receives it. */
export type Tx = TxOf<DB>;
/** What a query runs on: a client or a transaction. */
export type DbOrTx = DB | Tx;

/**
 * Server-side `lock_timeout` and `statement_timeout` for every session of a pool, in milliseconds.
 * The client ends a connection whose statement has no response `clientDeadlineMarginMs` past `statementMs`.
 */
export interface SessionTimeouts {
  lockMs: number;
  statementMs: number;
  /** Sets `idle_in_transaction_session_timeout`; absent = no limit. */
  idleInTransactionMs?: number;
}

interface CreatePgConnectionOpts {
  max: number;
  /** PEM CA for verified TLS; omit for plain connections (dev/test). */
  sslCa?: string;
  /** The process's parsed `DEBUG` flag. */
  debug?: boolean;
  /** Absent = the server defaults (no limit), and no deadline in the client. */
  sessionTimeouts?: SessionTimeouts;
  /** Identifies the pool in idle-connection failure warnings. */
  name?: string;
}

/** Idle duration (ms) before TCP keepalive probes detect dead peers or middlebox timeouts. */
const keepAliveIdleMs = 30_000;

/** How long past the server's statement timeout the client waits for its error: a frozen server never sends one. */
const clientDeadlineMarginMs = 5_000;

/** A connection attempt that takes longer fails the query waiting on it, as does a tenant transaction waiting for its tenant's part of a pool. */
export const connectTimeoutMs = 10_000;

/** The dialect drizzle builds for a node-postgres client without `jit` or `codecs`: no client here sets either. */
const dialect = new PgDialect({ codecs: nodePgCodecs });

/** A failed query's error holds its SQL with placeholders and no bound value: logs and traces export that error. */
const paramsInErrors = false;

/** Each client's query logger, for a transaction opened on its pool to log alike. */
const queryLoggers = new WeakMap<DB, Logger>();

/**
 * A drizzle client on a pool of its own; `debug` logs queries in development only: the logger prints bound values.
 * @param url - Its libpq TLS parameters are dropped: `sslCa` alone decides TLS.
 * @returns The client; its pool opens a connection on the first query.
 */
export const createPgConnection = (url: string, { max, sslCa, debug = false, sessionTimeouts, name = 'database' }: CreatePgConnectionOpts): DB => {
  const logger = debug && appConfig.mode === 'development' ? new DefaultLogger() : undefined;
  const db = pgDrizzle({
    connection: {
      ...verifiedPostgresConnection(url, sslCa),
      Client: DriverClient,
      // Spread because drizzle's option type omits DriverClient's custom keys.
      ...({ clientDeadlineMs: sessionTimeouts && sessionTimeouts.statementMs + clientDeadlineMarginMs } satisfies DriverClientConfig),
      connectionTimeoutMillis: connectTimeoutMs,
      max,
      // Long-lived pooled connections (the job lock) sit idle for minutes.
      keepAlive: true,
      keepAliveInitialDelayMillis: keepAliveIdleMs,
      // A zone-less value, such as one a migration casts to `timestamptz`, reads as UTC wherever the server runs.
      // Search path resolves `public` then temp tables, never a login-named schema.
      options: '-c TimeZone=UTC -c search_path=public,pg_temp',
      // Sent as startup parameters to remain enforced if the client disconnects.
      ...(sessionTimeouts ? { lock_timeout: sessionTimeouts.lockMs, statement_timeout: sessionTimeouts.statementMs } : {}),
      ...(sessionTimeouts?.idleInTransactionMs ? { idle_in_transaction_session_timeout: sessionTimeouts.idleInTransactionMs } : {}),
    },
    logger,
    paramsInErrors,
  });
  if (logger) queryLoggers.set(db, logger);
  // An idle connection the server ends (restart, failover) errors here; unhandled, the error ends the process.
  db.$client.on('error', (error: Error) => console.warn(`Pool ${name} dropped an idle connection: ${error.message}`));
  return db;
};

const transactionTracer = trace.getTracer('app-db');

/**
 * Runs `fn` like drizzle's `transaction()`, started by `opening` (BEGIN and its first statements) in one round trip.
 * A connection that failed is destroyed, never returned to the pool.
 * Records one `db.transaction` span, which times the connect, the opening and the end (`transactionAttributes`).
 * @param opening - Text with no bound parameters: every value in it is already escaped.
 * @throws When the client has no pool, or whatever the opening or `fn` throws.
 */
export async function transactionOpenedWith<T>(db: DB, opening: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const pool = db.$client;
  if (!isPool(pool)) throw new Error('A transaction opened in one round trip needs a pg pool');
  // Under an active span alone, as the pg instrumentation records a query.
  const span =
    trace.getActiveSpan() &&
    transactionTracer.startSpan(dbSpanNames.transaction, { kind: SpanKind.CLIENT, attributes: { 'db.system.name': 'postgresql' } });
  try {
    return await runTransaction(db, pool, span, opening, fn);
  } finally {
    span?.end();
  }
}

/**
 * Runs one of a transaction's own calls outside the active span, where the pg instrumentation records no span, and
 * writes its duration in ms on the transaction's span. Without that span the call runs as it is.
 */
async function timedOnSpan<T>(span: Span | undefined, attribute: string, call: () => Promise<T>): Promise<T> {
  if (!span) return call();
  const start = performance.now();
  try {
    return await context.with(trace.deleteSpan(context.active()), call);
  } finally {
    // Whole microseconds: a monitor's scrub can take the 17 digits of a raw double for a card number.
    span.setAttribute(attribute, Math.round((performance.now() - start) * 1000) / 1000);
  }
}

async function runTransaction<T>(db: DB, pool: Pool, span: Span | undefined, opening: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await timedOnSpan(span, transactionAttributes.connectMs, () => pool.connect());
  let broken: Error | undefined;
  const onError = (error: Error) => {
    broken ??= error;
  };
  client.on('error', onError);
  try {
    await timedOnSpan(span, transactionAttributes.beginMs, () => client.query(opening));
  } catch (error) {
    // BEGIN may have run before the statement that failed: destroying the connection ends that transaction.
    client.off('error', onError);
    client.release(true);
    throw error;
  }
  const tx: Tx = new NodePgTransaction(
    dialect,
    new NodePgSession(client, dialect, {}, { logger: queryLoggers.get(db), paramsInErrors }),
    {},
    undefined,
    false,
  );
  try {
    const result = await fn(tx);
    await timedOnSpan(span, transactionAttributes.commitMs, () => client.query('COMMIT'));
    return result;
  } catch (error) {
    if (!broken) {
      await timedOnSpan(span, transactionAttributes.rollbackMs, () => client.query('ROLLBACK')).catch((rollbackError: Error) => {
        broken = rollbackError;
      });
    }
    throw error;
  } finally {
    if (!broken) client.off('error', onError);
    client.release(broken);
  }
}

/**
 * Verifies the pool's database login matches `login` (which RLS policies bind to).
 * @throws When the database does not respond or signs in as a different login.
 */
export async function validateLogin(db: DB, login: LocalDatabaseRole): Promise<void> {
  const { rows } = await db.execute<{ login: string }>(sql`SELECT current_user AS login`);
  const signedInAs = rows.at(0)?.login;
  if (signedInAs !== login) throw new Error(`The database URL signs in as "${signedInAs}", and this process may run only as "${login}".`);
}

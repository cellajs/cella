import { context, ValueType } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { sql } from 'drizzle-orm';
import { isPool } from '#/db/create-connection';
import { baseDb } from '#/db/db';
import { baseLog } from '#/lib/pino';
import { otel } from '#/lib/tracing';
import { countChannelRows, countPublicUsers } from '#/modules/metrics/metrics-queries';

/** How often the totals are counted again; every export in between repeats the last count. */
const refreshMs = 15 * 60_000;

/** The first count waits past the worker's boot. */
const firstRefreshMs = 10_000;

/** A count's statement stops here: it holds a connection of the runtime pool. */
const statementMs = 10_000;

interface AppTotals {
  /** `current_database()`, the attribute the database's own metrics carry. */
  database: string;
  users: number;
  organizations: number;
}

/** Counts the totals in one read-only transaction on the runtime pool, untraced. */
const countTotals = () =>
  context.with(suppressTracing(context.active()), () =>
    baseDb.transaction(
      async (tx): Promise<AppTotals> => {
        await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${statementMs}`));
        const { rows } = await tx.execute<{ name: string }>(sql`SELECT current_database() AS name`);
        const ctx = { var: { db: tx } };
        return {
          database: rows[0].name,
          users: await countPublicUsers(ctx),
          organizations: await countChannelRows(ctx, { entityType: 'organization' }),
        };
      },
      { accessMode: 'read only' },
    ),
  );

/**
 * Reports the app's totals at every metric collection: the accounts the public user count stands for and the
 * organizations in tenants of a counted kind (`user.count`, `organization.count`). They are counted every 15 minutes,
 * the first time shortly after start, and a collection reports the last count, nothing before the first. A failed
 * count keeps the last one and logs, at most once an interval.
 */
export function registerAppCountMetrics(): void {
  const pool: unknown = baseDb.$client;
  if (!isPool(pool)) return;

  const meter = otel.meterProvider.getMeter('app-counts');
  const users = meter.createObservableUpDownCounter('user.count', {
    unit: '{user}',
    description: 'Accounts with a proven address, in no tenant or in one of a counted kind.',
    valueType: ValueType.INT,
  });
  const organizations = meter.createObservableUpDownCounter('organization.count', {
    unit: '{organization}',
    description: 'Organizations in tenants of a counted kind.',
    valueType: ValueType.INT,
  });

  let totals: AppTotals | null = null;
  const refresh = () =>
    countTotals().then(
      (counted) => {
        totals = counted;
      },
      (error) => baseLog.warn('app count metrics: no count this interval, the last one stays', { err: error }),
    );
  setTimeout(refresh, firstRefreshMs).unref();
  setInterval(refresh, refreshMs).unref();

  meter.addBatchObservableCallback(
    (result) => {
      if (!totals) return;
      const on = { 'postgresql.database.name': totals.database };
      result.observe(users, totals.users, on);
      result.observe(organizations, totals.organizations, on);
    },
    [users, organizations],
  );
}

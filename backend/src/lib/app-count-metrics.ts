// review:unreviewed

import { context, ValueType } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { sql } from 'drizzle-orm';
import { isPool } from 'shared/telemetry/pool-metrics';
import { baseDb } from '#/db/db';
import { baseLog } from '#/lib/pino';
import { otel } from '#/lib/tracing';
import { countChannelRows, countPublicUsers } from '#/modules/metrics/metrics-queries';

/** How often the counts are taken again; every export in between repeats the last count. */
const refreshMs = 15 * 60_000;

/** The first count waits past the jobs service's boot. */
const firstRefreshMs = 10_000;

/** Timeout of a count's statement, which holds a connection of the runtime pool. */
const statementMs = 10_000;

interface AppCounts {
  /** `current_database()`, the attribute the database's own metrics carry. */
  database: string;
  users: number;
  organizations: number;
}

const countApp = () =>
  context.with(suppressTracing(context.active()), () =>
    baseDb.transaction(
      async (tx): Promise<AppCounts> => {
        await tx.execute(sql`SELECT set_config('statement_timeout', ${String(statementMs)}, true)`);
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

/** Reports `user.count` and `organization.count` at every metric collection, from the last count. */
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

  let counts: AppCounts | null = null;
  const refresh = () =>
    countApp().then(
      (counted) => {
        counts = counted;
      },
      (error) => baseLog.warn('app count metrics: no count this interval, the last one stays', { err: error }),
    );
  setTimeout(refresh, firstRefreshMs).unref();
  setInterval(refresh, refreshMs).unref();

  meter.addBatchObservableCallback(
    (result) => {
      if (!counts) return;
      const on = { 'postgresql.database.name': counts.database };
      result.observe(users, counts.users, on);
      result.observe(organizations, counts.organizations, on);
    },
    [users, organizations],
  );
}

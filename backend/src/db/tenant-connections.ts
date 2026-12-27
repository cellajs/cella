// review:unreviewed

import { trace } from '@opentelemetry/api';
import { isPool } from 'shared/telemetry/pool-metrics';
import { dbSpanNames } from 'shared/telemetry/tracing';
import { tenantPartOf } from 'shared/tenant-part';
import { connectTimeoutMs, type DB } from '#/db/create-pg-connection';

/** Thrown when a tenant transaction exceeds the connect deadline waiting for its pool share; returns 503 to that tenant only. */
export class TenantConnectionsBusyError extends Error {
  constructor(organizationId: string) {
    super(`The tenant of organization ${organizationId} held its part of the pool's database connections through a waiter's connect deadline`);
    this.name = 'TenantConnectionsBusyError';
  }
}

/** A tenant's transactions on one pool: how many run, and the starts of those waiting, oldest first. */
interface TenantLine {
  running: number;
  waiting: (() => void)[];
}

/** Per pool, the line of each tenant with a transaction running or waiting, by organization id. */
const linesByPool = new WeakMap<object, Map<string, TenantLine>>();

const waitTracer = trace.getTracer('app-db');

/** The transactions waiting in a tenant's line on `db`'s pool, all tenants together: the pool's `waitingCount` holds none of them. */
export function tenantWaitingCount(db: DB): number {
  let waiting = 0;
  for (const line of linesByPool.get(db.$client)?.values() ?? []) waiting += line.waiting.length;
  return waiting;
}

const waitInLine = (line: TenantLine, organizationId: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const start = () => {
      clearTimeout(deadline);
      resolve();
    };
    const deadline = setTimeout(() => {
      line.waiting.splice(line.waiting.indexOf(start), 1);
      reject(new TenantConnectionsBusyError(organizationId));
    }, connectTimeoutMs);
    line.waiting.push(start);
  });

/**
 * Runs `run` once the tenant holds less than its part of `db`'s pool; the tenant's transactions past it wait first come first served.
 * A `db` without a pool, as the NODB stub, runs `run` at once. Under an active span, a wait is a `db.tenant_wait` span.
 * @throws TenantConnectionsBusyError when none of the tenant's transactions ended within `connectTimeoutMs`.
 */
export async function withTenantConnection<T>(db: DB, organizationId: string, run: () => Promise<T>): Promise<T> {
  const pool = db.$client;
  if (!isPool(pool)) return run();
  const { max } = pool.options;
  if (max === undefined) throw new Error('A pg pool without options.max: pg-pool sets it when it is made');

  let linesByTenant = linesByPool.get(pool);
  if (!linesByTenant) {
    linesByTenant = new Map();
    linesByPool.set(pool, linesByTenant);
  }
  const line = linesByTenant.get(organizationId) ?? { running: 0, waiting: [] };
  linesByTenant.set(organizationId, line);
  if (line.running < tenantPartOf(max)) line.running += 1;
  else {
    const span = trace.getActiveSpan() && waitTracer.startSpan(dbSpanNames.tenantWait);
    await waitInLine(line, organizationId).finally(() => span?.end());
  }

  try {
    return await run();
  } finally {
    // A waiter takes over the place: `running` stays, and a newcomer never passes the line.
    const next = line.waiting.shift();
    if (next) next();
    else {
      line.running -= 1;
      if (line.running === 0) linesByTenant.delete(organizationId);
    }
  }
}

// review status:unreviewed

import { eq, sql } from 'drizzle-orm';
import { baseDb } from '#/db/db';
import { tenantsTable } from '#/modules/tenants/tenants-db';

const hasDb = typeof baseDb.select === 'function';

const prepared = <T extends object>(name: string, build: () => T): T => {
  if (hasDb) return build();
  return new Proxy({} as T, {
    get() {
      throw new Error(`Prepared statement "${name}" is unavailable: this process runs without a database connection (NODB).`);
    },
  });
};

/**
 * Runs a query as a statement named after its text, which Postgres plans once per connection: a lookup on every request.
 * Leave a list unnamed: its text varies per caller, and its best plan depends on the filter's values.
 * A migration that changes a selected column's type fails the statement on each connection opened before it.
 */
export const executeNamed = <T>(query: { prepare: () => { execute: () => Promise<T> } }): Promise<T> => query.prepare().execute();

/** The tenant row of an id (`execute({ id })`); read it through `loadTenant`, which caches it. */
export const findTenantById = prepared('find_tenant_by_id', () =>
  baseDb
    .select()
    .from(tenantsTable)
    .where(eq(tenantsTable.id, sql.placeholder('id')))
    .limit(1)
    .prepare('find_tenant_by_id'),
);

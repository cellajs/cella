import { eq, sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import type { ActorContext, TenantDbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { transactionOpenedWith } from '#/db/create-connection';
import { baseDb, type DbOrTx, type Tx } from '#/db/db';
import { type TenantSessionVars, tenantTransactionOpening } from '#/db/tenant-transaction-opening';
import { markContextOpened } from '#/db/write-transaction';
import { writeContextMessage } from '#/lib/write-context';
import { organizationsTable } from '#/modules/organization/organization-db';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusal } from '#/modules/tenants/tenant-serving';

/** What each live tenant transaction runs as, so a nested request for the same tenant joins it on its connection. */
const openTransactions = new WeakMap<DbOrTx, TenantSessionVars & { readOnly: boolean }>();

/** Read-write tenant transactions this process committed, per tenant. */
const committedWrites = new Map<string, number>();

/**
 * How many read-write tenant transactions this process committed for a tenant. Two equal counts say no write of the
 * tenant committed here between them, which is what lets a stored read stand in for a new one.
 */
export const tenantWriteCount = (tenantId: string): number => committedWrites.get(tenantId) ?? 0;

/**
 * A transaction on the runtime pool that starts with the session variables the RLS policies read. A read-write one
 * also emits the write context of its request or job, and counts in `tenantWriteCount` once it committed, before its
 * caller goes on. A read emits nothing: the message would cost it WAL.
 * @throws A tenant id outside the id alphabet, before a connection is taken.
 */
const tenantTransaction = async <T>(vars: TenantSessionVars, readOnly: boolean, fn: (tx: Tx) => Promise<T>): Promise<T> => {
  const context = readOnly ? null : await writeContextMessage();
  const result = await transactionOpenedWith(baseDb, tenantTransactionOpening(vars, readOnly, context), (tx) => {
    openTransactions.set(tx, { ...vars, readOnly });
    markContextOpened(tx);
    return fn(tx);
  });
  if (!readOnly) committedWrites.set(vars.tenantId, tenantWriteCount(vars.tenantId) + 1);
  return result;
};

/**
 * The tenant of an organization the actor is admitted to: through its binding there, which holds only while the tenant
 * serves the actor (the guard that set the actor decided), and for a system admin through the organization row of a
 * tenant that serves, as `tenantGuard` admits one. A client's organization id only selects among them.
 * @throws AppError 404 for an organization the actor holds no binding in, unless a system admin asks for one that exists
 *   in a tenant that serves.
 */
const admittedTenantOf = async (ctx: ActorContext, organizationId: string): Promise<string> => {
  const { actor, isSystemAdmin } = ctx.var;
  const bound =
    actor.kind === 'service'
      ? actor.bindings.some((binding) => binding.organizationId === organizationId) && actor.tenantId
      : actor.bindings.find((binding) => binding.organizationId === organizationId)?.tenantId;
  if (bound) return bound;

  const [organization] = isSystemAdmin
    ? await baseDb.select({ tenantId: organizationsTable.tenantId }).from(organizationsTable).where(eq(organizationsTable.id, organizationId))
    : [];
  const tenant = organization && (await loadTenant(organization.tenantId));
  if (!tenant || tenantRefusal(tenant)) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });
  return tenant.id;
};

/** `set_config` is transaction-local; inside a savepoint it reverts on rollback but survives release. */
const setIncludeDeleted = (tx: DbOrTx, value: boolean) => tx.execute(sql`SELECT set_config('app.include_deleted', ${String(value)}, true)`);

/**
 * A tenant transaction for a request: `fn` gets a clone of the context whose `db` is the transaction. A context already
 * inside a tenant transaction for the same tenant joins it as a savepoint, so `fn` sees the open transaction's
 * uncommitted rows and a throw above it still rolls everything back; this is what lets a module hook, such as
 * `onDemoCreated`, call an operation that opens its own transaction. The tenant is the guard's, or the one
 * `organizationId` selects (`admittedTenantOf`).
 * @throws AppError 404 for an organization the actor is not admitted to (`admittedTenantOf`).
 * @throws When the open transaction belongs to another tenant, or is read only while the request is not.
 * @throws When `ctx.var.db` is a transaction no tenant helper opened, such as a `writeTransaction`: a tenant
 *   transaction beside it would take a second connection, which misses its uncommitted rows and can wait forever on
 *   its locks.
 */
const requestTransaction = async <T>(
  ctx: ActorContext,
  organizationId: string | undefined,
  includeDeleted: boolean,
  readOnly: boolean,
  fn: (txCtx: ActorContext) => Promise<T>,
): Promise<T> => {
  const tenantId = organizationId ? await admittedTenantOf(ctx, organizationId) : ctx.var.tenantId;
  // An organization a route without the guards selects scopes `fn` as the guards would: its read builders read it.
  const scope = organizationId ? { tenantId, organizationId } : {};
  const open = openTransactions.get(ctx.var.db);
  if (!open && !('$client' in ctx.var.db)) throw new Error('Tenant transaction refused: the context is in a transaction no tenant helper opened');
  if (!open) return tenantTransaction({ tenantId, includeDeleted }, readOnly, (tx) => fn({ var: { ...ctx.var, ...scope, db: tx } }));

  if (open.tenantId !== tenantId) throw new Error('Tenant transaction refused: the open transaction belongs to another tenant');
  if (open.readOnly && !readOnly) throw new Error('Tenant transaction refused: the open transaction is read only');

  return ctx.var.db.transaction(async (tx) => {
    openTransactions.set(tx, { ...open, includeDeleted });
    markContextOpened(tx);
    if (open.includeDeleted !== includeDeleted) await setIncludeDeleted(tx, includeDeleted);
    const result = await fn({ var: { ...ctx.var, ...scope, db: tx } });
    // A rolled-back savepoint reverts the setting itself; a released one keeps it, so the outer value goes back by hand.
    if (open.includeDeleted !== includeDeleted) await setIncludeDeleted(tx, open.includeDeleted);
    return result;
  });
};

/**
 * Read-only RLS transaction for code with no request behind it, such as a CDC listener or a
 * scheduled job. Opens with `tenantTransactionOpening` like every tenant transaction, so a policy
 * that starts reading a new `app.*` variable needs no change in background callers. Product read
 * policies are tenant-scoped, so any per-user rule must be applied explicitly by the caller.
 * `includeDeleted` reads tombstones too.
 */
export const tenantReadById = <T>(tenantId: string, fn: (tx: DbOrTx) => Promise<T>, { includeDeleted = false } = {}): Promise<T> =>
  tenantTransaction({ tenantId, includeDeleted }, true, fn);

/**
 * Read-only RLS transaction for a public read, on a route without `tenantGuard`: `fn` runs only for a tenant that is
 * active, not past its end and of a kind that shares with the public (`appConfig.tenantKinds`). A share link reads its
 * code's tenant id first and its rows here. `fn` gets the tenant beside the connection, which `getValidChannel` reads.
 * @returns undefined for an unknown tenant or one no public read serves, without running `fn`.
 */
export const publicTenantRead = async <T>(tenantId: string, fn: (readCtx: TenantDbContext) => Promise<T>): Promise<T | undefined> => {
  const tenant = await loadTenant(tenantId);
  const serves = !!tenant && !tenantRefusal(tenant) && appConfig.tenantKinds[tenant.kind].publicSharing;
  return serves ? tenantReadById(tenantId, (tx) => fn({ var: { db: tx, tenantId } })) : undefined;
};

/** Read-write RLS transaction for a scheduled job that works one tenant's rows, as {@link tenantReadById} reads them. */
export const tenantContextById = <T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  tenantTransaction({ tenantId, includeDeleted: false }, false, fn);

/** Which tenant a request transaction runs as, and whether it reaches soft-deleted rows. */
type RequestTransactionOptions = {
  /**
   * Opens the tenant of this organization, on a route without `tenantGuard` that reads several (`admittedTenantOf`).
   * Default: `ctx.var.tenantId`.
   */
  organizationId?: string;
  /** Sets `app.include_deleted`: reads see tombstones, and an UPDATE's WHERE reaches them, since the tenant policy filters it too. */
  includeDeleted?: boolean;
};

/**
 * Read-only tenant RLS transaction for a request's product reads. A write reads the rows it changes (`forUpdate`
 * included) in a savepoint of its own tenant transaction.
 */
export const tenantRead = <T>(
  ctx: ActorContext,
  fn: (readCtx: ActorContext) => Promise<T>,
  { organizationId, includeDeleted = false }: RequestTransactionOptions = {},
): Promise<T> => requestTransaction(ctx, organizationId, includeDeleted, true, fn);

/** Read-write tenant RLS transaction for a request's writes: the tenant policy checks each row read or written against its session variables. */
export const tenantContext = <T>(
  ctx: ActorContext,
  fn: (txCtx: ActorContext) => Promise<T>,
  { organizationId, includeDeleted = false }: RequestTransactionOptions = {},
): Promise<T> => requestTransaction(ctx, organizationId, includeDeleted, false, fn);

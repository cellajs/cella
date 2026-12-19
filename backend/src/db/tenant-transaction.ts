// review:unreviewed

import { sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import type { ActorContext, DbContext, GuardVariables, TenantDbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { transactionOpenedWith } from '#/db/create-connection';
import { baseDb, type DbOrTx, type Tx } from '#/db/db';
import { withTenantConnection } from '#/db/tenant-connections';
import { type TenantSessionVars, tenantTransactionOpening } from '#/db/tenant-transaction-opening';
import { noteProvenanceOpened } from '#/db/write-transaction';
import { writeProvenanceMessage } from '#/lib/write-provenance';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusal } from '#/modules/tenants/tenant-serving';

/** Vars of each open tenant transaction, which a nested request for the same tenant joins on its connection. */
const openTransactions = new WeakMap<DbOrTx, TenantSessionVars & { readOnly: boolean }>();

/** Read-write tenant transactions this process committed, per tenant. */
const committedWrites = new Map<string, number>();

/** Tenant writes this process committed: two equal counts mean no write of the tenant committed here in between. */
export const tenantWriteCount = (tenantId: string): number => committedWrites.get(tenantId) ?? 0;

/**
 * Only a read-write transaction emits its provenance: a read would pay WAL for the message.
 * A read-write one counts in `tenantWriteCount` once it commits, before the code that opened it goes on.
 * @throws A tenant id outside the id alphabet, before a connection is taken.
 */
const tenantTransaction = async <T>(vars: TenantSessionVars, readOnly: boolean, fn: (tx: Tx) => Promise<T>): Promise<T> => {
  const provenance = readOnly ? null : await writeProvenanceMessage();
  const opening = tenantTransactionOpening(vars, readOnly, provenance);
  const result = await withTenantConnection(baseDb, vars.tenantId, () =>
    transactionOpenedWith(baseDb, opening, (tx) => {
      openTransactions.set(tx, { ...vars, readOnly });
      noteProvenanceOpened(tx);
      return fn(tx);
    }),
  );
  if (!readOnly) committedWrites.set(vars.tenantId, tenantWriteCount(vars.tenantId) + 1);
  return result;
};

/**
 * The tenant of an organization the actor is admitted to: a client's `organizationId` only selects among them.
 * A binding admits only while its tenant serves the actor: the guard that set the actor decided.
 * @throws AppError 404 without a binding in the organization.
 */
const admittedTenantOf = (ctx: { var: Pick<GuardVariables, 'actor'> }, organizationId: string): string => {
  const { actor } = ctx.var;
  const bound =
    actor.kind === 'service_account'
      ? actor.bindings.some((binding) => binding.organizationId === organizationId) && actor.tenantId
      : actor.bindings.find((binding) => binding.organizationId === organizationId)?.tenantId;
  if (!bound) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });
  return bound;
};

/** What a tenant transaction reads of a request: its connection, the tenant `tenantGuard` set and who acts. */
type TenantRequestVars = Pick<ActorContext['var'], 'db' | 'tenantId' | 'actor'>;

/** `set_config` is transaction-local; inside a savepoint it reverts on rollback but survives release. */
const setIncludeDeleted = (tx: DbOrTx, value: boolean) => tx.execute(sql`SELECT set_config('app.include_deleted', ${String(value)}, true)`);

/**
 * A nested call for the same tenant joins the open transaction and sees its uncommitted rows.
 * A nested write runs in a savepoint: a throw undoes its writes alone, and a later throw outside undoes them too.
 * A nested read runs in the open transaction itself: an SQL error in it ends the whole transaction.
 * @throws AppError 404 for an organization the actor is not admitted to.
 * @throws When the open transaction belongs to another tenant, or is read only while the request is not.
 * @throws When `ctx.var.db` is a transaction no tenant helper opened: a second connection may hang on its locks.
 */
const requestTransaction = async <V extends TenantRequestVars, T>(
  ctx: { var: V },
  organizationId: string | undefined,
  includeDeleted: boolean,
  readOnly: boolean,
  fn: (txCtx: { var: V }) => Promise<T>,
): Promise<T> => {
  const tenantId = organizationId ? admittedTenantOf(ctx, organizationId) : ctx.var.tenantId;
  // With `organizationId`, `fn` gets the tenant and organization ids the guards would set: the readable-rows filters read them.
  const guardIds = organizationId ? { tenantId, organizationId } : {};
  const open = openTransactions.get(ctx.var.db);
  if (!open && !('$client' in ctx.var.db)) throw new Error('Tenant transaction refused: the context is in a transaction no tenant helper opened');
  if (!open) return tenantTransaction({ tenantId, includeDeleted }, readOnly, (tx) => fn({ var: { ...ctx.var, ...guardIds, db: tx } }));

  if (open.tenantId !== tenantId) throw new Error('Tenant transaction refused: the open transaction belongs to another tenant');
  if (open.readOnly && !readOnly) throw new Error('Tenant transaction refused: the open transaction is read only');

  if (readOnly && open.includeDeleted === includeDeleted) return fn({ var: { ...ctx.var, ...guardIds } });

  // A switched `app.include_deleted` needs the savepoint in a read too: its rollback restores the setting.
  return ctx.var.db.transaction(async (tx) => {
    openTransactions.set(tx, { ...open, includeDeleted });
    noteProvenanceOpened(tx);
    if (open.includeDeleted !== includeDeleted) await setIncludeDeleted(tx, includeDeleted);
    const result = await fn({ var: { ...ctx.var, ...guardIds, db: tx } });
    // A rolled-back savepoint reverts the setting itself; a released one keeps it.
    if (open.includeDeleted !== includeDeleted) await setIncludeDeleted(tx, open.includeDeleted);
    return result;
  });
};

/** Read-only RLS transaction for code without a request; the calling code applies any per-user read rule. */
export const tenantReadById = <T>(tenantId: string, fn: (tx: DbOrTx) => Promise<T>, { includeDeleted = false } = {}): Promise<T> =>
  tenantTransaction({ tenantId, includeDeleted }, true, fn);

/**
 * Read-only RLS transaction for a visitor read, on a route without `tenantGuard`.
 * @returns undefined without running `fn` unless the tenant serves and its kind has `shareLinks`.
 */
export const visitorTenantRead = async <T>(tenantId: string, fn: (readCtx: TenantDbContext) => Promise<T>): Promise<T | undefined> => {
  const tenant = await loadTenant(tenantId);
  const serves = !!tenant && !tenantRefusal(tenant) && appConfig.tenantKinds[tenant.kind].shareLinks;
  return serves ? tenantReadById(tenantId, (tx) => fn({ var: { db: tx, tenantId } })) : undefined;
};

/** Read-write RLS transaction for a scheduled job that writes one tenant's rows. */
export const tenantWriteById = <T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  tenantTransaction({ tenantId, includeDeleted: false }, false, fn);

interface TenantReadOpts {
  /** Opens this organization's tenant, on a route without `tenantGuard`; default `ctx.var.tenantId`. */
  organizationId?: string;
  /** Sets `app.include_deleted`: reads and UPDATEs reach tombstones, which the tenant policy hides otherwise. */
  includeDeleted?: boolean;
}

/**
 * Read-only RLS transaction; a write reads its rows, `forUpdate` too, in its own open transaction.
 * `fn` gets the variables of `ctx` with the transaction as `db`.
 */
export function tenantRead<V extends TenantRequestVars, T>(
  ctx: { var: V },
  fn: (readCtx: { var: V }) => Promise<T>,
  options?: TenantReadOpts,
): Promise<T>;
/** On a route without `tenantGuard`: `fn` gets the context with `organizationId` and its tenant id, and no tenant row. */
export function tenantRead<T, C extends DbContext & { var: Pick<GuardVariables, 'actor'> }>(
  ctx: C,
  fn: (readCtx: C & TenantDbContext & { var: Pick<GuardVariables, 'organizationId'> }) => Promise<T>,
  options: TenantReadOpts & { organizationId: string },
): Promise<T>;
// Reads `ctx.var.tenantId` only without `organizationId`, where the first overload guarantees it.
export function tenantRead<T>(
  ctx: ActorContext,
  fn: (readCtx: ActorContext) => Promise<T>,
  { organizationId, includeDeleted = false }: TenantReadOpts = {},
): Promise<T> {
  return requestTransaction(ctx, organizationId, includeDeleted, true, fn);
}

/**
 * Read-write RLS transaction for a request: the tenant policy checks each row read or written.
 * `fn` gets the variables of `ctx` with the transaction as `db`.
 */
export const tenantWrite = <V extends ActorContext['var'], T>(
  ctx: { var: V },
  fn: (txCtx: { var: V }) => Promise<T>,
  { includeDeleted = false }: Pick<TenantReadOpts, 'includeDeleted'> = {},
): Promise<T> => requestTransaction(ctx, undefined, includeDeleted, false, fn);

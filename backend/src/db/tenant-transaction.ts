// review:unreviewed

import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import type { ActorContext, DbContext, GuardVariables, TenantDbContext } from '#/core/context';
import { transactionOpenedWith } from '#/db/create-pg-connection';
import { baseDb, type DbOrTx, type Tx } from '#/db/db';
import { withTenantConnection } from '#/db/tenant-connections';
import { tenantTransactionOpening } from '#/db/tenant-transaction-opening';
import { noteProvenanceOpened } from '#/db/write-transaction';
import { writeProvenanceMessage } from '#/lib/write-provenance';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRejection } from '#/modules/tenants/tenant-serving';

/** The organization of each open tenant transaction, which a nested request for the same organization joins on its connection. */
const openTransactions = new WeakMap<DbOrTx, { organizationId: string; readOnly: boolean }>();

/** Read-write tenant transactions this process committed, per organization. */
const committedWrites = new Map<string, number>();

/** Tenant writes this process committed: two equal counts mean no write of the organization committed here in between. */
export const tenantWriteCount = (organizationId: string): number => committedWrites.get(organizationId) ?? 0;

/**
 * Only a read-write transaction emits its provenance: a read would pay WAL for the message.
 * A read-write one counts in `tenantWriteCount` once it commits, before the code that opened it goes on.
 * @throws An organization id that is not a UUID, before a connection is taken.
 */
const tenantTransaction = async <T>(organizationId: string, readOnly: boolean, fn: (tx: Tx) => Promise<T>): Promise<T> => {
  const provenance = readOnly ? null : await writeProvenanceMessage();
  const opening = tenantTransactionOpening(organizationId, readOnly, provenance);
  const result = await withTenantConnection(baseDb, organizationId, () =>
    transactionOpenedWith(baseDb, opening, (tx) => {
      openTransactions.set(tx, { organizationId, readOnly });
      noteProvenanceOpened(tx);
      return fn(tx);
    }),
  );
  if (!readOnly) committedWrites.set(organizationId, tenantWriteCount(organizationId) + 1);
  return result;
};

/**
 * Admits the actor to an organization: a client's `organizationId` only selects among its bindings, and a service account
 * acts only in its own organization. A binding admits only while its tenant serves the actor: the guard that set the actor decided.
 * @throws AppError 404 without a binding in the organization.
 */
const requireAdmitted = (ctx: { var: Pick<GuardVariables, 'actor'> }, organizationId: string): void => {
  const { actor } = ctx.var;
  const bound = actor.bindings.some((binding) => binding.organizationId === organizationId);
  const own = actor.kind !== 'service_account' || actor.organizationId === organizationId;
  if (!bound || !own) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });
};

/** What a tenant transaction reads of a request: its connection, the organization `tenantGuard` set and who acts. */
type TenantRequestVars = Pick<ActorContext['var'], 'db' | 'organizationId' | 'actor'>;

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
  admittedOrganizationId: string | undefined,
  readOnly: boolean,
  fn: (txCtx: { var: V }) => Promise<T>,
): Promise<T> => {
  if (admittedOrganizationId) requireAdmitted(ctx, admittedOrganizationId);
  const organizationId = admittedOrganizationId ?? ctx.var.organizationId;
  // `fn` gets the organization id the guards would set: the readable-rows filters read it.
  const vars = { ...ctx.var, organizationId };
  const open = openTransactions.get(ctx.var.db);
  if (!open && !('$client' in ctx.var.db)) throw new Error('Tenant transaction rejected: the context is in a transaction no tenant helper opened');
  if (!open) return tenantTransaction(organizationId, readOnly, (tx) => fn({ var: { ...vars, db: tx } }));

  if (open.organizationId !== organizationId) throw new Error('Tenant transaction rejected: the open transaction belongs to another tenant');
  if (open.readOnly && !readOnly) throw new Error('Tenant transaction rejected: the open transaction is read only');

  if (readOnly) return fn({ var: vars });

  return ctx.var.db.transaction((tx) => {
    openTransactions.set(tx, open);
    noteProvenanceOpened(tx);
    return fn({ var: { ...vars, db: tx } });
  });
};

/** Read-only RLS transaction for code without a request; the calling code applies any per-user read rule. */
export const tenantReadById = <T>(organizationId: string, fn: (tx: DbOrTx) => Promise<T>): Promise<T> => tenantTransaction(organizationId, true, fn);

/**
 * Read-only RLS transaction for a visitor read, on a route without `tenantGuard`.
 * @returns undefined without running `fn` unless the tenant serves and its kind has `shareLinks`.
 */
export const visitorTenantRead = async <T>(organizationId: string, fn: (readCtx: TenantDbContext) => Promise<T>): Promise<T | undefined> => {
  const tenant = await loadTenant(organizationId);
  const serves = !!tenant && !tenantRejection(tenant) && appConfig.tenantKinds[tenant.kind].shareLinks;
  return serves ? tenantReadById(organizationId, (tx) => fn({ var: { db: tx, organizationId } })) : undefined;
};

/** Read-write RLS transaction for a scheduled job that writes one tenant's rows. */
export const tenantWriteById = <T>(organizationId: string, fn: (tx: Tx) => Promise<T>): Promise<T> => tenantTransaction(organizationId, false, fn);

interface TenantReadOpts {
  /** Opens this organization's tenant after the binding check, on a route without `tenantGuard`; default `ctx.var.organizationId`. */
  organizationId?: string;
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
/** On a route without `tenantGuard`: `fn` gets the context with `organizationId`, and no tenant row. */
export function tenantRead<T, C extends DbContext & { var: Pick<GuardVariables, 'actor'> }>(
  ctx: C,
  fn: (readCtx: C & TenantDbContext) => Promise<T>,
  options: TenantReadOpts & { organizationId: string },
): Promise<T>;
// Reads `ctx.var.organizationId` only without the option, where the first overload guarantees it.
export function tenantRead<T>(ctx: ActorContext, fn: (readCtx: ActorContext) => Promise<T>, { organizationId }: TenantReadOpts = {}): Promise<T> {
  return requestTransaction(ctx, organizationId, true, fn);
}

/**
 * Read-write RLS transaction for a request: the tenant policy checks each row read or written.
 * `fn` gets the variables of `ctx` with the transaction as `db`.
 */
export const tenantWrite = <V extends ActorContext['var'], T>(ctx: { var: V }, fn: (txCtx: { var: V }) => Promise<T>): Promise<T> =>
  requestTransaction(ctx, undefined, false, fn);

import { and, count, desc, eq, getColumns, gt, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { actorsTable } from '#/modules/actors/actors-db';
import { insertActors } from '#/modules/actors/actors-queries';
import { membershipBaseSelect } from '#/modules/memberships/helpers/select';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { type ApiKeyModel, apiKeySafeColumns, apiKeysTable, type InsertApiKeyModel } from '#/modules/service-accounts/api-keys-db';
import { type InsertServiceAccountModel, type ServiceAccountModel, serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { getIsoDate } from '#/utils/iso-date';
import { searchFilter } from '#/utils/sql';

interface InTenantOpts {
  tenantId: string;
}

/** A service account with the activity time its `actors` row holds. */
export type ServiceAccountWithActivity = ServiceAccountModel & { lastSeenAt: string | null };

/** The activity time comes from `actors` ({@link serviceAccountActorJoin}), outside CDC. */
const serviceAccountSelect = { ...getColumns(serviceAccountsTable), lastSeenAt: actorsTable.lastSeenAt };

/** Joins an account's `actors` row; every query that selects {@link serviceAccountSelect} needs it. */
const serviceAccountActorJoin = eq(actorsTable.id, serviceAccountsTable.id);

/** The accounts a tenant's admins manage: every one but the account an LTI connection writes as. */
const managedInTenant = (tenantId: string) => and(eq(serviceAccountsTable.tenantId, tenantId), isNull(serviceAccountsTable.connectionId));

/** The account by id inside a tenant, or undefined; undefined too for the account an LTI connection writes as. */
export async function findServiceAccountInTenant(ctx: DbContext, { id, tenantId }: InTenantOpts & { id: string }) {
  const [account] = await ctx.var.db
    .select(serviceAccountSelect)
    .from(serviceAccountsTable)
    .innerJoin(actorsTable, serviceAccountActorJoin)
    .where(and(eq(serviceAccountsTable.id, id), managedInTenant(tenantId)))
    .limit(1);
  return account;
}

interface FindServiceAccountsPaginatedOpts extends InTenantOpts {
  q?: string;
  offset: number;
  limit: number;
}

/**
 * A page of the accounts the tenant's admins manage, newest first, and the total. A tenant holds one organization, so
 * tenant scope is organization scope.
 */
export async function findServiceAccountsPaginated(ctx: DbContext, { tenantId, q, offset, limit }: FindServiceAccountsPaginatedOpts) {
  const where: (SQL | undefined)[] = [managedInTenant(tenantId)];
  const search = searchFilter([serviceAccountsTable.name], q);
  if (search) where.push(search);

  const itemsQuery = ctx.var.db
    .select(serviceAccountSelect)
    .from(serviceAccountsTable)
    .innerJoin(actorsTable, serviceAccountActorJoin)
    .where(and(...where))
    .orderBy(desc(serviceAccountsTable.createdAt))
    .limit(limit)
    .offset(offset);
  const totalQuery = ctx.var.db
    .select({ total: count() })
    .from(serviceAccountsTable)
    .where(and(...where));
  return resolveListTotal(itemsQuery, exactTotal(totalQuery));
}

/** The only way to insert a service account: its `actors` row of kind `service` goes first, in one transaction. */
export async function insertServiceAccount(ctx: DbContext, { values }: { values: InsertServiceAccountModel }): Promise<ServiceAccountModel> {
  const id = values.id ?? generateId();
  return writeTransaction(ctx, async (txCtx) => {
    await insertActors(txCtx, { ids: [id], kind: 'service' });
    const [account] = await txCtx.var.db
      .insert(serviceAccountsTable)
      .values({ ...values, id })
      .returning();
    return account;
  });
}

interface UpdateServiceAccountOpts extends InTenantOpts {
  id: string;
  values: Partial<Pick<InsertServiceAccountModel, 'name' | 'status' | 'updatedAt' | 'updatedBy'>>;
}

/** The updated account, or undefined when no such account exists in the tenant. */
export async function updateServiceAccount(ctx: DbContext, { id, tenantId, values }: UpdateServiceAccountOpts) {
  const [account] = await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(serviceAccountsTable)
      .set(values)
      .where(and(eq(serviceAccountsTable.id, id), eq(serviceAccountsTable.tenantId, tenantId)))
      .returning(),
  );
  return account;
}

/**
 * Disables the account an LTI connection writes as, at the connection's delete. The account stays, and what it wrote
 * keeps naming it. It keeps the connection's id too: no admin comes to manage it.
 */
export async function disableConnectionServiceAccount(ctx: DbContext, { connectionId, by }: { connectionId: string; by: ActorId }) {
  await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(serviceAccountsTable)
      .set({ status: 'disabled', ...updateStamps(by) })
      .where(eq(serviceAccountsTable.connectionId, connectionId)),
  );
}

/** The id of the account an LTI connection writes as; undefined before one was made. */
export async function findConnectionServiceAccountId(ctx: DbContext, { connectionId }: { connectionId: string }) {
  const [account] = await ctx.var.db
    .select({ id: serviceAccountsTable.id })
    .from(serviceAccountsTable)
    .where(eq(serviceAccountsTable.connectionId, connectionId))
    .limit(1);
  return account?.id;
}

/** Accounts are disabled, never deleted; only active ones the tenant's admins manage count against the quota. */
export async function countActiveServiceAccounts(ctx: DbContext, { tenantId }: InTenantOpts): Promise<number> {
  return ctx.var.db.$count(serviceAccountsTable, and(managedInTenant(tenantId), eq(serviceAccountsTable.status, 'active')));
}

/** Revoked and expired keys do not count against the quota; they stay only as the audit trail. */
export async function countLiveApiKeys(ctx: DbContext, { tenantId }: InTenantOpts): Promise<number> {
  const unexpired = or(isNull(apiKeysTable.expiresAt), gt(apiKeysTable.expiresAt, getIsoDate()));
  return ctx.var.db.$count(apiKeysTable, and(eq(apiKeysTable.tenantId, tenantId), isNull(apiKeysTable.revokedAt), unexpired));
}

interface FindApiKeyWithAccountOpts {
  /** A presented key by its hash, or the key an access token names by its id. */
  key: { hash: string } | { id: string };
  /** The account the key must belong to; any account when omitted. */
  actorId?: string;
}

/**
 * A key with its service account, then the organizations the account is bound in with its issuer's memberships there,
 * in two reads, for `apiKeyRefusal`. The row includes the hash: for the machine guard and the token endpoint only.
 * @returns The key, its account, the organizations (each once) and the issuer's memberships in them, none once the
 * issuer is gone; undefined when no such key exists.
 */
export async function findApiKeyWithAccount(ctx: DbContext, { key, actorId }: FindApiKeyWithAccountOpts) {
  const [row] = await ctx.var.db
    .select({ apiKey: apiKeysTable, account: serviceAccountsTable })
    .from(apiKeysTable)
    .innerJoin(serviceAccountsTable, eq(serviceAccountsTable.id, apiKeysTable.actorId))
    .where(
      and(
        'hash' in key ? eq(apiKeysTable.hash, key.hash) : eq(apiKeysTable.id, key.id),
        actorId === undefined ? undefined : eq(apiKeysTable.actorId, actorId),
      ),
    )
    .limit(1);
  if (!row) return undefined;

  // Only a person's session issues a key: its writer is a user, matched as a plain id.
  const issuerId: string | null = row.apiKey.createdBy;
  const organizationIds = row.account.bindings.map(({ organizationId }) => organizationId);
  const standing =
    issuerId && organizationIds.length > 0
      ? await ctx.var.db
          .select({ organization: organizationsTable, membership: membershipBaseSelect })
          .from(organizationsTable)
          .leftJoin(membershipsTable, and(eq(membershipsTable.organizationId, organizationsTable.id), eq(membershipsTable.userId, issuerId)))
          .where(and(inArray(organizationsTable.id, organizationIds), eq(organizationsTable.tenantId, row.account.tenantId)))
      : [];
  const organizations = [...new Map(standing.map(({ organization }) => [organization.id, organization])).values()];
  const issuerMemberships = standing.flatMap(({ membership }) => (membership ? [membership] : []));
  return { ...row, organizations, issuerMemberships };
}

/** The actor's keys without the hash, newest first; revoked and expired ones included. */
export async function findApiKeysByActor(ctx: DbContext, { actorId }: { actorId: string }) {
  return ctx.var.db.select(apiKeySafeColumns).from(apiKeysTable).where(eq(apiKeysTable.actorId, actorId)).orderBy(desc(apiKeysTable.createdAt));
}

interface InsertApiKeyOpts {
  /** Prefix, last four and hash of a generated key (`generateApiKey`); the plaintext is never stored. */
  values: InsertApiKeyModel;
}

/** Stores a generated key; returns its row without the hash. */
export async function insertApiKey(ctx: DbContext, { values }: InsertApiKeyOpts): Promise<ApiKeyModel> {
  const [apiKey] = await writeTransaction(ctx, (txCtx) => txCtx.var.db.insert(apiKeysTable).values(values).returning(apiKeySafeColumns));
  return apiKey;
}

interface ScheduleApiKeyExpiryOpts {
  actorId: string;
  id: string;
  expiresAt: string;
}

/**
 * Sets `expiresAt` on a live key of the actor for the roll overlap, never later than an expiry it already has.
 * @returns The key's scopes and expiry from before the change, for its successor; null when no such key exists.
 */
export async function scheduleApiKeyExpiry(ctx: DbContext, { actorId, id, expiresAt }: ScheduleApiKeyExpiryOpts) {
  return writeTransaction(ctx, async ({ var: { db } }) => {
    const [row] = await db
      .select({ scopes: apiKeysTable.scopes, expiresAt: apiKeysTable.expiresAt })
      .from(apiKeysTable)
      .where(and(eq(apiKeysTable.id, id), eq(apiKeysTable.actorId, actorId), isNull(apiKeysTable.revokedAt)))
      .for('update');
    if (!row) return null;
    await db
      .update(apiKeysTable)
      .set({ expiresAt: sql`LEAST(${apiKeysTable.expiresAt}, ${expiresAt}::timestamptz)` })
      .where(eq(apiKeysTable.id, id));
    return row;
  });
}

interface RevokeApiKeyOpts {
  actorId: string;
  id: string;
  revokedBy: string;
}

/** Revokes a live key now; a second call finds nothing, so the first `revokedAt` stays as the audit timestamp. */
export async function revokeApiKey(ctx: DbContext, { actorId, id, revokedBy }: RevokeApiKeyOpts) {
  const [row] = await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(apiKeysTable)
      .set({ revokedAt: getIsoDate(), revokedBy })
      .where(and(eq(apiKeysTable.id, id), eq(apiKeysTable.actorId, actorId), isNull(apiKeysTable.revokedAt)))
      .returning(apiKeySafeColumns),
  );
  return row ?? null;
}

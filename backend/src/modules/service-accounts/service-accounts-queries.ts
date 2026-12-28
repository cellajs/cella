// review:unreviewed

import { and, eq, getColumns, gt, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { cappedTotal, resolveListTotal } from '#/db/utils/list-total';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { actorsTable } from '#/modules/actors/actors-db';
import { insertActors } from '#/modules/actors/actors-queries';
import { membershipBaseSelect } from '#/modules/memberships/helpers/select';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { type ApiKeyModel, apiKeysTable, type InsertApiKeyModel, servedApiKeyColumns } from '#/modules/service-accounts/api-keys-db';
import { type InsertServiceAccountModel, type ServiceAccountModel, serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { getIsoDate } from '#/utils/iso-date';
import { creationOrder } from '#/utils/order-column';
import { searchWhere } from '#/utils/text-search-where';

interface InTenantOpts {
  organizationId: string;
}

/** A service account with the last-seen time its `actors` row holds. */
export interface ServiceAccountWithLastSeen extends ServiceAccountModel {
  lastSeenAt: string | null;
}

/** `lastSeenAt` comes from the `actors` row, outside CDC. */
const serviceAccountSelect = { ...getColumns(serviceAccountsTable), lastSeenAt: actorsTable.lastSeenAt };

/** Every query that selects `serviceAccountSelect` needs this join. */
const serviceAccountActorJoin = eq(actorsTable.id, serviceAccountsTable.id);

/** Accounts an organization's admins manage: all but the account an LTI connection writes as. */
const managedInTenant = (organizationId: string) =>
  and(eq(serviceAccountsTable.organizationId, organizationId), isNull(serviceAccountsTable.connectionId));

/** The account by id in an organization; undefined when missing or when an LTI connection writes as it. */
export async function findServiceAccountInTenant(ctx: DbContext, { id, organizationId }: InTenantOpts & { id: string }) {
  const rows = await ctx.var.db
    .select(serviceAccountSelect)
    .from(serviceAccountsTable)
    .innerJoin(actorsTable, serviceAccountActorJoin)
    .where(and(eq(serviceAccountsTable.id, id), managedInTenant(organizationId)))
    .limit(1);
  return rows.at(0);
}

interface FindServiceAccountsPageOpts extends InTenantOpts {
  q?: string;
  offset: number;
  limit: number;
}

/** A page of the accounts an organization's admins manage. */
export async function findServiceAccountsPage(ctx: DbContext, { organizationId, q, offset, limit }: FindServiceAccountsPageOpts) {
  const where: (SQL | undefined)[] = [managedInTenant(organizationId)];
  const search = searchWhere([serviceAccountsTable.name], q);
  if (search) where.push(search);

  const itemsQuery = ctx.var.db
    .select(serviceAccountSelect)
    .from(serviceAccountsTable)
    .innerJoin(actorsTable, serviceAccountActorJoin)
    .where(and(...where))
    .orderBy(...creationOrder(serviceAccountsTable, 'desc'))
    .limit(limit)
    .offset(offset);
  const rows = ctx.var.db
    .select({ id: serviceAccountsTable.id })
    .from(serviceAccountsTable)
    .where(and(...where));
  return resolveListTotal(itemsQuery, cappedTotal(ctx.var.db, rows), { limit, offset });
}

/** The only way to insert a service account: its `actors` row of kind `service` goes first, in one transaction. */
export async function insertServiceAccount(ctx: DbContext, { values }: { values: InsertServiceAccountModel }): Promise<ServiceAccountModel> {
  const id = values.id ?? generateId();
  return writeTransaction(ctx, async (txCtx) => {
    await insertActors(txCtx, { ids: [id], kind: 'service_account' });
    const [account] = await txCtx.var.db
      .insert(serviceAccountsTable)
      .values({ ...values, id })
      .returning();
    return account;
  });
}

interface UpdateServiceAccountOpts extends InTenantOpts {
  id: string;
  values: Partial<Pick<InsertServiceAccountModel, 'name' | 'status'>>;
  by: ActorId;
  /** Defaults to now; a decision that stamps two rows passes its one moment. */
  at?: string;
}

/** The account updated with the stamps, or undefined when no such account exists in the organization. */
export async function updateServiceAccount(ctx: DbContext, { id, organizationId, values, by, at }: UpdateServiceAccountOpts) {
  const rows = await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(serviceAccountsTable)
      .set({ ...values, ...updateStamps(by, at) })
      .where(and(eq(serviceAccountsTable.id, id), eq(serviceAccountsTable.organizationId, organizationId)))
      .returning(),
  );
  return rows.at(0);
}

/** Disables, never deletes, the account an LTI connection writes as; its `connectionId` stays: no admin manages it. */
export async function disableConnectionServiceAccount(ctx: DbContext, { connectionId, by }: { connectionId: string; by: ActorId }) {
  await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(serviceAccountsTable)
      .set({ status: 'disabled', ...updateStamps(by) })
      .where(eq(serviceAccountsTable.connectionId, connectionId)),
  );
}

/** The id of the account an LTI connection writes as; undefined until that account exists. */
export async function findConnectionServiceAccountId(ctx: DbContext, { connectionId }: { connectionId: string }) {
  const [account] = await ctx.var.db
    .select({ id: serviceAccountsTable.id })
    .from(serviceAccountsTable)
    .where(eq(serviceAccountsTable.connectionId, connectionId))
    .limit(1);
  return account?.id;
}

/** Accounts are disabled, never deleted; only active ones the organization's admins manage count against the quota. */
export async function countActiveServiceAccounts(ctx: DbContext, { organizationId }: InTenantOpts): Promise<number> {
  return ctx.var.db.$count(serviceAccountsTable, and(managedInTenant(organizationId), eq(serviceAccountsTable.status, 'active')));
}

/** An API key that works: neither revoked nor past its expiry. */
const activeApiKeyWhere = () => and(isNull(apiKeysTable.revokedAt), or(isNull(apiKeysTable.expiresAt), gt(apiKeysTable.expiresAt, getIsoDate())));

/** Revoked and expired API keys do not count against the quota; they stay only as the audit trail. */
export async function countActiveApiKeys(ctx: DbContext, { organizationId }: InTenantOpts): Promise<number> {
  return ctx.var.db.$count(apiKeysTable, and(eq(apiKeysTable.organizationId, organizationId), activeApiKeyWhere()));
}

interface FindApiKeyWithAccountOpts {
  /** A presented API key by its hash, or the API key an access token identifies by its id. */
  key: { hash: string } | { id: string };
  /** The account the API key must belong to; any account when omitted. */
  actorId?: string;
}

/**
 * An API key with its service account, the account's organizations and the creator's memberships in them.
 * The row includes the hash: for `machineGuard` and the token endpoint only.
 * @returns Undefined when no such API key exists; no memberships once the creator is gone.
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
  const creatorId: string | null = row.apiKey.createdBy;
  const organizationIds = row.account.bindings.map(({ organizationId }) => organizationId);
  const standing =
    creatorId && organizationIds.length > 0
      ? await ctx.var.db
          .select({ organization: organizationsTable, membership: membershipBaseSelect })
          .from(organizationsTable)
          .leftJoin(membershipsTable, and(eq(membershipsTable.organizationId, organizationsTable.id), eq(membershipsTable.userId, creatorId)))
          .where(and(inArray(organizationsTable.id, organizationIds), eq(organizationsTable.id, row.account.organizationId)))
      : [];
  const organizations = [...new Map(standing.map(({ organization }) => [organization.id, organization])).values()];
  const creatorMemberships = standing.flatMap(({ membership }) => (membership ? [membership] : []));
  return { ...row, organizations, creatorMemberships };
}

/** The actor's API keys without the hash, revoked and expired ones included. */
export async function findApiKeysByActor(ctx: DbContext, { actorId }: { actorId: string }) {
  return ctx.var.db
    .select(servedApiKeyColumns)
    .from(apiKeysTable)
    .where(eq(apiKeysTable.actorId, actorId))
    .orderBy(...creationOrder(apiKeysTable, 'desc'));
}

interface InsertApiKeyOpts {
  /** Prefix, last four and hash of a generated key (`generateApiKey`); the plaintext is never stored. */
  values: InsertApiKeyModel;
}

/** Stores a generated API key; returns its row without the hash. */
export async function insertApiKey(ctx: DbContext, { values }: InsertApiKeyOpts): Promise<ApiKeyModel> {
  const [apiKey] = await writeTransaction(ctx, (txCtx) => txCtx.var.db.insert(apiKeysTable).values(values).returning(servedApiKeyColumns));
  return apiKey;
}

interface ScheduleApiKeyExpiryOpts {
  actorId: string;
  id: string;
  expiresAt: string;
}

/**
 * Sets `expiresAt` on an active API key of the actor for the roll overlap, never later than an expiry it already has.
 * @returns The API key's scopes and expiry from before the change, for its successor; null when no such API key exists or it has expired.
 */
export async function scheduleApiKeyExpiry(ctx: DbContext, { actorId, id, expiresAt }: ScheduleApiKeyExpiryOpts) {
  return writeTransaction(ctx, async ({ var: { db } }) => {
    const [row] = await db
      .select({ scopes: apiKeysTable.scopes, expiresAt: apiKeysTable.expiresAt })
      .from(apiKeysTable)
      .where(and(eq(apiKeysTable.id, id), eq(apiKeysTable.actorId, actorId), activeApiKeyWhere()))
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
  revokedBy: ActorId;
}

/** Revokes an active API key now; a second call finds nothing, so the first `revokedAt` stays as the audit timestamp. */
export async function revokeApiKey(ctx: DbContext, { actorId, id, revokedBy }: RevokeApiKeyOpts) {
  const rows = await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db
      .update(apiKeysTable)
      .set({ revokedAt: getIsoDate(), revokedBy })
      .where(and(eq(apiKeysTable.id, id), eq(apiKeysTable.actorId, actorId), isNull(apiKeysTable.revokedAt)))
      .returning(servedApiKeyColumns),
  );
  return rows.at(0) ?? null;
}

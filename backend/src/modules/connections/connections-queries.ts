import { and, arrayOverlaps, eq, inArray, ne, or } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import type { ServiceAccountId } from '#/db/utils/ids';
import { servedColumns } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import {
  type ConnectionKind,
  connectionsTable,
  type InsertConnectionModel,
  isLtiConnection,
  type ServedConnection,
} from '#/modules/connections/connections-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { servingTenantRow, servingTenantWhere } from '#/modules/tenants/tenant-serving';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { emailsTable } from '#/modules/user/emails-db';
import { identitiesTable } from '#/modules/user/identities-db';
import { pick } from '#/utils/pick';

/** Every column an answer may carry: all but the private key. */
const connectionColumns = servedColumns(connectionsTable);

interface FindConnectionsByTenantOpts {
  tenantId: string;
  /** Narrows to one kind; every kind when left out. */
  kind?: ConnectionKind;
}

/** The tenant's connections, oldest first, without their private keys; an LTI one still registering is left out. */
export const findConnectionsByTenant = async (ctx: DbContext, { tenantId, kind }: FindConnectionsByTenantOpts): Promise<ServedConnection[]> =>
  ctx.var.db
    .select(connectionColumns)
    .from(connectionsTable)
    .where(
      and(
        eq(connectionsTable.tenantId, tenantId),
        kind ? eq(connectionsTable.kind, kind) : undefined,
        or(ne(connectionsTable.kind, 'lti'), ne(connectionsTable.status, 'pending')),
      ),
    )
    .orderBy(connectionsTable.createdAt);

interface FindConnectionByIdOpts {
  id: string;
  /** Narrows to one tenant's connection, for the tenant-scoped routes. */
  tenantId?: string;
}

/** A connection by id, also when it is pending or disabled; undefined when none matches. */
export const findConnectionById = async (ctx: DbContext, { id, tenantId }: FindConnectionByIdOpts) => {
  const [row] = await ctx.var.db
    .select()
    .from(connectionsTable)
    .where(and(eq(connectionsTable.id, id), tenantId ? eq(connectionsTable.tenantId, tenantId) : undefined))
    .limit(1);
  return row;
};

/** Whether the connection exists and is active: what a grant consented through it rests on, as its session does. */
export const isActiveConnection = async (ctx: DbContext, { id }: { id: string }): Promise<boolean> => {
  const [row] = await ctx.var.db
    .select({ id: connectionsTable.id })
    .from(connectionsTable)
    .where(and(eq(connectionsTable.id, id), eq(connectionsTable.status, 'active')))
    .limit(1);
  return !!row;
};

/** A connection with the organization its tenant holds (null before the organization exists): what the entry page shows. */
export const findConnectionEntry = async (ctx: DbContext, { id }: { id: string }) => {
  const [row] = await ctx.var.db
    .select({ connection: connectionsTable, organization: pick(organizationsTable, ['id', 'name', 'slug', 'thumbnailUrl']) })
    .from(connectionsTable)
    .leftJoin(organizationsTable, eq(organizationsTable.tenantId, connectionsTable.tenantId))
    .where(eq(connectionsTable.id, id))
    .limit(1);
  return row;
};

interface FindActiveSsoConnectionByClaimOpts {
  federation: string;
  /** The asserted value of the federation's tenant claim, lower case. */
  claimValue: string;
}

/** The active SSO connection of a tenant that serves, which accepts the asserted institution value, for a sign-in that started without one. */
export const findActiveSsoConnectionByClaim = async (ctx: DbContext, { federation, claimValue }: FindActiveSsoConnectionByClaimOpts) => {
  const [row] = await ctx.var.db
    .select()
    .from(connectionsTable)
    .where(
      and(
        eq(connectionsTable.kind, 'sso'),
        eq(connectionsTable.federation, federation),
        eq(connectionsTable.status, 'active'),
        servingTenantWhere(connectionsTable.tenantId),
        arrayOverlaps(connectionsTable.claimValues, [claimValue]),
      ),
    )
    .limit(1);
  return row;
};

export interface FindConnectionsClaimingOpts {
  federation: string;
  claimValues: string[];
  /** The connection being updated, whose own values do not collide. */
  excludeId?: string;
}

/** SSO connections of any tenant that already accept one of the values. */
export const findConnectionsClaiming = async (ctx: DbContext, { federation, claimValues, excludeId }: FindConnectionsClaimingOpts) =>
  ctx.var.db
    .select({ id: connectionsTable.id, tenantId: connectionsTable.tenantId, claimValues: connectionsTable.claimValues })
    .from(connectionsTable)
    .where(
      and(
        eq(connectionsTable.kind, 'sso'),
        eq(connectionsTable.federation, federation),
        arrayOverlaps(connectionsTable.claimValues, claimValues),
        excludeId ? ne(connectionsTable.id, excludeId) : undefined,
      ),
    );

/** How many LTI connections a tenant holds, pending ones included. */
export const countLtiConnections = (ctx: DbContext, { tenantId }: { tenantId: string }) =>
  ctx.var.db.$count(connectionsTable, and(eq(connectionsTable.tenantId, tenantId), eq(connectionsTable.kind, 'lti')));

/** Inserts a connection; the unique indexes refuse a second SSO connection of a tenant and a second LTI registration of one client. */
export const insertConnection = async (ctx: DbContext, { values }: { values: InsertConnectionModel }): Promise<ServedConnection> => {
  const [row] = await ctx.var.db.insert(connectionsTable).values(values).returning(connectionColumns);
  return row;
};

/**
 * Locks a connection's row until the caller's transaction ends, leaving rows that reference it free to be written:
 * what hangs off one connection is made one transaction after the other, and a delete waits for it.
 * @returns False when no such connection exists, also once a delete committed.
 */
export const lockConnection = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db.select({ id: connectionsTable.id }).from(connectionsTable).where(eq(connectionsTable.id, id)).for('no key update');
  return rows.length > 0;
};

/**
 * Holds a connection's row against its delete until the caller's transaction ends, and against nothing else: a delete
 * waits for the write under way, and none follows it.
 * @returns False when no such connection exists, also once a delete committed.
 */
export const holdConnection = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db.select({ id: connectionsTable.id }).from(connectionsTable).where(eq(connectionsTable.id, id)).for('key share');
  return rows.length > 0;
};

/**
 * A tenant's connection by id, its row locked for its delete until the caller's transaction ends. The lock waits for
 * every write that references the row, a session's or an identity's included; each one after it waits for the
 * transaction and then finds the row gone.
 * @returns Undefined when the tenant holds no such connection.
 */
export const lockConnectionForDelete = async (ctx: DbContext, { id, tenantId }: { id: string; tenantId: string }) => {
  const [row] = await ctx.var.db
    .select()
    .from(connectionsTable)
    .where(and(eq(connectionsTable.id, id), eq(connectionsTable.tenantId, tenantId)))
    .for('update');
  return row;
};

interface UpdateConnectionOpts {
  id: string;
  tenantId: string;
  values: Partial<
    Pick<InsertConnectionModel, 'name' | 'clientId' | 'claimValues' | 'status' | 'jitProvisioning' | 'config' | 'updatedAt' | 'updatedBy'>
  >;
}

/** Writes `values` to one tenant's connection; the updated row without its private key, or undefined when the tenant holds no such connection. */
export const updateConnection = async (ctx: DbContext, { id, tenantId, values }: UpdateConnectionOpts) => {
  const [row] = await ctx.var.db
    .update(connectionsTable)
    .set(values)
    .where(and(eq(connectionsTable.id, id), eq(connectionsTable.tenantId, tenantId)))
    .returning(connectionColumns);
  return row;
};

/** The ids of the registered LTI connections, whichever tenant holds them: what the key rotation walks. */
export const findKeyedLtiConnectionIds = async (ctx: DbContext) => {
  const rows = await ctx.var.db
    .select({ id: connectionsTable.id })
    .from(connectionsTable)
    .where(and(eq(connectionsTable.kind, 'lti'), ne(connectionsTable.status, 'pending')));
  return rows.map(({ id }) => id);
};

/** Writes an LTI connection's keys, encrypted for its row as `connection-key.ts` encrypts them. */
export const updateConnectionKeys = (ctx: DbContext, { id, privateJwk, by }: { id: string; privateJwk: string; by: ServiceAccountId }) =>
  ctx.var.db
    .update(connectionsTable)
    .set({ privateJwk, ...updateStamps(by) })
    .where(eq(connectionsTable.id, id));

/** Deletes one tenant's connection; the deleted row, or undefined when the tenant holds no such connection. */
export const deleteConnection = async (ctx: DbContext, { id, tenantId }: { id: string; tenantId: string }) => {
  const [row] = await ctx.var.db
    .delete(connectionsTable)
    .where(and(eq(connectionsTable.id, id), eq(connectionsTable.tenantId, tenantId)))
    .returning();
  return row;
};

/** The tenant's SSO connection (one per tenant), whatever its status; undefined when none. */
export const findSsoConnectionByTenant = async (ctx: DbContext, { tenantId }: { tenantId: string }) => {
  const [row] = await ctx.var.db
    .select()
    .from(connectionsTable)
    .where(and(eq(connectionsTable.tenantId, tenantId), eq(connectionsTable.kind, 'sso')))
    .limit(1);
  return row;
};

/**
 * The active SSO connections of tenants that serve, among these tenants' and these connections: the institutions a
 * member could connect their account to, and those an identity of theirs came through.
 */
export const findInstitutionConnections = async (ctx: DbContext, { tenantIds, connectionIds }: { tenantIds: string[]; connectionIds: string[] }) => {
  if (!tenantIds.length && !connectionIds.length) return [];
  return ctx.var.db
    .select()
    .from(connectionsTable)
    .where(
      and(
        eq(connectionsTable.kind, 'sso'),
        eq(connectionsTable.status, 'active'),
        servingTenantWhere(connectionsTable.tenantId),
        or(inArray(connectionsTable.tenantId, tenantIds), inArray(connectionsTable.id, connectionIds)),
      ),
    );
};

/** The federations with at least one active connection of a tenant that serves: the generic entrance shows a button per federation. */
export const findActiveSsoFederations = async (ctx: DbContext) => {
  const rows = await ctx.var.db
    .selectDistinct({ federation: connectionsTable.federation })
    .from(connectionsTable)
    .where(and(eq(connectionsTable.kind, 'sso'), eq(connectionsTable.status, 'active'), servingTenantWhere(connectionsTable.tenantId)));
  return rows.map(({ federation }) => federation);
};

/**
 * The tenant's connection the user holds an identity through, if any: the fact that binds them to the tenant's
 * sign-in policy. Externals without such an identity are not bound.
 */
export const findUserSsoConnection = async (ctx: DbContext, { userId, tenantId }: { userId: string; tenantId: string }) => {
  const [row] = await ctx.var.db
    .select({ id: connectionsTable.id })
    .from(identitiesTable)
    .innerJoin(connectionsTable, eq(connectionsTable.id, identitiesTable.connectionId))
    .where(and(eq(identitiesTable.userId, userId), eq(identitiesTable.kind, 'sso'), eq(connectionsTable.tenantId, tenantId)))
    .limit(1);
  return row;
};

/**
 * The connection and tenant policy that govern an address proven through a federation: the ledger row's proof
 * names the federation, the account's identity through it names the connection, the connection's tenant holds the
 * policy. Undefined for an address proven any other way, and while the connection is not active or its tenant serves
 * no one (`connectionServes`).
 */
export const findAddressGovernance = async (ctx: DbContext, { email }: { email: string }) => {
  const [row] = await ctx.var.db
    .select({ connectionId: connectionsTable.id, name: connectionsTable.name, authStrategies: tenantsTable.authStrategies })
    .from(emailsTable)
    .innerJoin(
      identitiesTable,
      and(eq(identitiesTable.userId, emailsTable.userId), eq(identitiesTable.kind, 'sso'), eq(identitiesTable.provider, emailsTable.lastVerifiedVia)),
    )
    .innerJoin(connectionsTable, eq(connectionsTable.id, identitiesTable.connectionId))
    .innerJoin(tenantsTable, eq(tenantsTable.id, connectionsTable.tenantId))
    .where(and(eq(emailsTable.email, email), eq(connectionsTable.status, 'active'), servingTenantRow()))
    .limit(1);
  return row;
};

interface FindActiveLtiConnectionsOpts {
  issuer: string;
  /** Narrows to the connections of these client ids; every connection of the issuer when left out. */
  clientIds?: string[];
}

/** The active LTI connections of a platform's issuer, whichever tenant that serves holds them: what a launch is checked against. */
export const findActiveLtiConnections = async (ctx: DbContext, { issuer, clientIds }: FindActiveLtiConnectionsOpts) => {
  const rows = await ctx.var.db
    .select()
    .from(connectionsTable)
    .where(
      and(
        eq(connectionsTable.kind, 'lti'),
        eq(connectionsTable.status, 'active'),
        servingTenantWhere(connectionsTable.tenantId),
        eq(connectionsTable.issuer, issuer),
        clientIds === undefined ? undefined : inArray(connectionsTable.clientId, clientIds),
      ),
    )
    .limit(2);
  return rows.filter(isLtiConnection);
};

/** The LTI connection that holds a platform's issuer and client id, whichever tenant holds it; undefined when none does. */
export const findLtiConnectionByClient = async (ctx: DbContext, { issuer, clientId }: { issuer: string; clientId: string }) => {
  const [row] = await ctx.var.db
    .select({ id: connectionsTable.id, tenantId: connectionsTable.tenantId })
    .from(connectionsTable)
    .where(and(eq(connectionsTable.kind, 'lti'), eq(connectionsTable.issuer, issuer), eq(connectionsTable.clientId, clientId)));
  return row;
};

// review:unreviewed

import { and, arrayOverlaps, eq, inArray, isNotNull, ne, or } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { servedColumns } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import {
  type ConnectionModel,
  connectionsTable,
  type InsertConnectionModel,
  isLtiConnection,
  type ServedConnection,
} from '#/modules/connections/connections-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { servingTenantWhere, tenantServesWhere } from '#/modules/tenants/tenant-serving';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { emailsTable } from '#/modules/user/emails-db';
import { identitiesTable } from '#/modules/user/identities-db';
import { creationOrder } from '#/utils/order-column';
import { pick } from '#/utils/pick';

/** Every column but the private key. */
const connectionColumns = servedColumns(connectionsTable);

/** The tenant's connections of one kind, oldest first, without private keys; a `pending` LTI connection is left out. */
export const findConnectionsByTenant = async (
  ctx: DbContext,
  { organizationId, kind }: Pick<ConnectionModel, 'organizationId' | 'kind'>,
): Promise<ServedConnection[]> =>
  ctx.var.db
    .select(connectionColumns)
    .from(connectionsTable)
    .where(
      and(
        eq(connectionsTable.organizationId, organizationId),
        eq(connectionsTable.kind, kind),
        kind === 'lti' ? ne(connectionsTable.status, 'pending') : undefined,
      ),
    )
    .orderBy(...creationOrder(connectionsTable, 'asc'));

interface FindConnectionByIdOpts {
  id: string;
  /** Any organization's connection when left out. */
  organizationId?: string;
}

/** A connection by id, also when it is pending or disabled; undefined when none matches. */
export const findConnectionById = async (ctx: DbContext, { id, organizationId }: FindConnectionByIdOpts) => {
  const rows = await ctx.var.db
    .select()
    .from(connectionsTable)
    .where(and(eq(connectionsTable.id, id), organizationId ? eq(connectionsTable.organizationId, organizationId) : undefined))
    .limit(1);
  return rows.at(0);
};

/** Whether the connection exists and is active; a session or an OAuth grant that came through it needs both. */
export const isActiveConnection = async (ctx: DbContext, { id }: { id: string }): Promise<boolean> => {
  const [row] = await ctx.var.db
    .select({ id: connectionsTable.id })
    .from(connectionsTable)
    .where(and(eq(connectionsTable.id, id), eq(connectionsTable.status, 'active')))
    .limit(1);
  return !!row;
};

/** A connection with its organization. */
export const findConnectionWithOrganization = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db
    .select({ connection: connectionsTable, organization: pick(organizationsTable, ['id', 'name', 'slug', 'thumbnailUrl']) })
    .from(connectionsTable)
    .innerJoin(organizationsTable, eq(organizationsTable.id, connectionsTable.organizationId))
    .where(eq(connectionsTable.id, id))
    .limit(1);
  return rows.at(0);
};

interface FindActiveSsoConnectionByClaimOpts {
  federation: string;
  /** The asserted value of the federation's tenant claim, lower case. */
  claimValue: string;
}

/** The active SSO connection of a serving tenant that accepts the asserted claim value. */
export const findActiveSsoConnectionByClaim = async (ctx: DbContext, { federation, claimValue }: FindActiveSsoConnectionByClaimOpts) => {
  const rows = await ctx.var.db
    .select()
    .from(connectionsTable)
    .where(
      and(
        eq(connectionsTable.kind, 'sso'),
        eq(connectionsTable.federation, federation),
        eq(connectionsTable.status, 'active'),
        servingTenantWhere(connectionsTable.organizationId),
        arrayOverlaps(connectionsTable.claimValues, [claimValue]),
      ),
    )
    .limit(1);
  return rows.at(0);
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
    .select({ id: connectionsTable.id, organizationId: connectionsTable.organizationId, claimValues: connectionsTable.claimValues })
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
export const countLtiConnections = async (ctx: DbContext, { organizationId }: { organizationId: string }): Promise<number> =>
  ctx.var.db.$count(connectionsTable, and(eq(connectionsTable.organizationId, organizationId), eq(connectionsTable.kind, 'lti')));

/** Inserts a connection; rejected for a tenant's second SSO connection or a client's second LTI registration. */
export const insertConnection = async (ctx: DbContext, { values }: { values: InsertConnectionModel }): Promise<ServedConnection> => {
  const [row] = await ctx.var.db.insert(connectionsTable).values(values).returning(connectionColumns);
  return row;
};

/**
 * Locks the row until the transaction ends, one writer per connection at a time; rows that reference it stay writable.
 * @returns False when no such connection exists, also once a delete committed.
 */
export const lockConnection = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db.select({ id: connectionsTable.id }).from(connectionsTable).where(eq(connectionsTable.id, id)).for('no key update');
  return rows.length > 0;
};

/**
 * Blocks the connection's delete, and nothing else, until the caller's transaction ends.
 * @returns False when no such connection exists, also once a delete committed.
 */
export const holdConnection = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db.select({ id: connectionsTable.id }).from(connectionsTable).where(eq(connectionsTable.id, id)).for('key share');
  return rows.length > 0;
};

/**
 * Locks a tenant's connection for delete: writes that reference it finish first, and later ones find it gone.
 * @returns The connection's kind; undefined when the tenant holds no such connection.
 */
export const lockConnectionForDelete = async (ctx: DbContext, { id, organizationId }: { id: string; organizationId: string }) => {
  const rows = await ctx.var.db
    .select({ kind: connectionsTable.kind })
    .from(connectionsTable)
    .where(and(eq(connectionsTable.id, id), eq(connectionsTable.organizationId, organizationId)))
    .for('update');
  return rows.at(0);
};

interface UpdateConnectionOpts {
  id: string;
  organizationId: string;
  values: Partial<Pick<InsertConnectionModel, 'name' | 'clientId' | 'claimValues' | 'status' | 'jitProvisioning' | 'config'>>;
  /** Null when the writer is gone, e.g. a registration link whose creator was deleted. */
  by: ActorId | null;
}

/** Updates a tenant's connection with the stamps; returns it without its private key, or undefined when none matches. */
export const updateConnection = async (ctx: DbContext, { id, organizationId, values, by }: UpdateConnectionOpts) => {
  const rows = await ctx.var.db
    .update(connectionsTable)
    .set({ ...values, ...updateStamps(by) })
    .where(and(eq(connectionsTable.id, id), eq(connectionsTable.organizationId, organizationId)))
    .returning(connectionColumns);
  return rows.at(0);
};

/** The ids of the registered LTI connections across all tenants. */
export const findKeyedLtiConnectionIds = async (ctx: DbContext) => {
  const rows = await ctx.var.db
    .select({ id: connectionsTable.id })
    .from(connectionsTable)
    .where(and(eq(connectionsTable.kind, 'lti'), ne(connectionsTable.status, 'pending')));
  return rows.map(({ id }) => id);
};

/** Every connection that holds keys, with them as stored. */
export const findConnectionKeys = async (ctx: DbContext) =>
  ctx.var.db
    .select({ id: connectionsTable.id, privateJwk: connectionsTable.privateJwk })
    .from(connectionsTable)
    .where(isNotNull(connectionsTable.privateJwk));

/** Writes a connection's keys, already encrypted for its row by `connection-key.ts`; no person changed the row, and its stamps stay. */
export const updateConnectionKeys = async (ctx: DbContext, { id, privateJwk }: { id: string; privateJwk: string }): Promise<void> => {
  await ctx.var.db.update(connectionsTable).set({ privateJwk }).where(eq(connectionsTable.id, id));
};

/** Deletes one tenant's connection; a no-op when the tenant holds no such connection. */
export const deleteConnection = async (ctx: DbContext, { id, organizationId }: { id: string; organizationId: string }): Promise<void> => {
  await ctx.var.db.delete(connectionsTable).where(and(eq(connectionsTable.id, id), eq(connectionsTable.organizationId, organizationId)));
};

/** The tenant's SSO connection in any status; undefined when none. */
export const findSsoConnectionByTenant = async (ctx: DbContext, { organizationId }: { organizationId: string }) => {
  const rows = await ctx.var.db
    .select()
    .from(connectionsTable)
    .where(and(eq(connectionsTable.organizationId, organizationId), eq(connectionsTable.kind, 'sso')))
    .limit(1);
  return rows.at(0);
};

/** The active SSO connections of serving tenants, matched by `organizationIds` or by `connectionIds`. */
export const findInstitutionConnections = async (
  ctx: DbContext,
  { organizationIds, connectionIds }: { organizationIds: string[]; connectionIds: string[] },
) => {
  if (!organizationIds.length && !connectionIds.length) return [];
  return ctx.var.db
    .select()
    .from(connectionsTable)
    .where(
      and(
        eq(connectionsTable.kind, 'sso'),
        eq(connectionsTable.status, 'active'),
        servingTenantWhere(connectionsTable.organizationId),
        or(inArray(connectionsTable.organizationId, organizationIds), inArray(connectionsTable.id, connectionIds)),
      ),
    );
};

/** The federations with at least one active SSO connection of a serving tenant. */
export const findActiveSsoFederations = async (ctx: DbContext) => {
  const rows = await ctx.var.db
    .selectDistinct({ federation: connectionsTable.federation })
    .from(connectionsTable)
    .where(and(eq(connectionsTable.kind, 'sso'), eq(connectionsTable.status, 'active'), servingTenantWhere(connectionsTable.organizationId)));
  return rows.map(({ federation }) => federation);
};

/** The tenant's connection behind the user's SSO identity; only such users fall under the tenant's sign-in methods. */
export const findUserSsoConnection = async (ctx: DbContext, { userId, organizationId }: { userId: string; organizationId: string }) => {
  const rows = await ctx.var.db
    .select({ id: connectionsTable.id })
    .from(identitiesTable)
    .innerJoin(connectionsTable, eq(connectionsTable.id, identitiesTable.connectionId))
    .where(and(eq(identitiesTable.userId, userId), eq(identitiesTable.kind, 'sso'), eq(connectionsTable.organizationId, organizationId)))
    .limit(1);
  return rows.at(0);
};

/**
 * The connection and tenant sign-in methods that govern an address proven through a federation.
 * @returns Undefined for an address proven another way, an inactive connection or a tenant that serves no one.
 */
export const findAddressGovernance = async (ctx: DbContext, { email }: { email: string }) => {
  const rows = await ctx.var.db
    .select({ connectionId: connectionsTable.id, name: connectionsTable.name, authMethods: tenantsTable.authMethods })
    .from(emailsTable)
    .innerJoin(
      identitiesTable,
      and(eq(identitiesTable.userId, emailsTable.userId), eq(identitiesTable.kind, 'sso'), eq(identitiesTable.provider, emailsTable.lastProvenVia)),
    )
    .innerJoin(connectionsTable, eq(connectionsTable.id, identitiesTable.connectionId))
    .innerJoin(tenantsTable, eq(tenantsTable.id, connectionsTable.organizationId))
    .where(and(eq(emailsTable.email, email), eq(connectionsTable.status, 'active'), tenantServesWhere()))
    .limit(1);
  return rows.at(0);
};

interface FindActiveLtiConnectionsOpts {
  issuer: string;
  /** Every connection of the issuer when left out. */
  clientIds?: string[];
}

/** The active LTI connections of a platform's issuer across serving tenants. */
export const findActiveLtiConnections = async (ctx: DbContext, { issuer, clientIds }: FindActiveLtiConnectionsOpts) => {
  const rows = await ctx.var.db
    .select()
    .from(connectionsTable)
    .where(
      and(
        eq(connectionsTable.kind, 'lti'),
        eq(connectionsTable.status, 'active'),
        servingTenantWhere(connectionsTable.organizationId),
        eq(connectionsTable.issuer, issuer),
        clientIds === undefined ? undefined : inArray(connectionsTable.clientId, clientIds),
      ),
    )
    .limit(2);
  return rows.filter(isLtiConnection);
};

/** The LTI connection of a platform's issuer and client id in any tenant; undefined when none matches. */
export const findLtiConnectionByClient = async (ctx: DbContext, { issuer, clientId }: { issuer: string; clientId: string }) => {
  const rows = await ctx.var.db
    .select({ id: connectionsTable.id, organizationId: connectionsTable.organizationId })
    .from(connectionsTable)
    .where(and(eq(connectionsTable.kind, 'lti'), eq(connectionsTable.issuer, issuer), eq(connectionsTable.clientId, clientId)));
  return rows.at(0);
};

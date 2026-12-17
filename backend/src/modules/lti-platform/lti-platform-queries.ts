// review:unreviewed

import { and, asc, eq, getColumns, gt, inArray, isNotNull, sql } from 'drizzle-orm';
import { type Access, hierarchy } from 'shared';
import type { ActorBinding, DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { updateStamps } from '#/db/utils/stamps';
import { writeTransaction } from '#/db/write-transaction';
import { ltiInstallationsTable } from '#/modules/lti-platform/lti-installations-db';
import type { LtiToolConfig, UpdateLtiInstallationInput } from '#/modules/lti-platform/lti-platform-schema';
import { type InsertLtiResourceLinkModel, type LtiResourceLinkModel, ltiResourceLinksTable } from '#/modules/lti-platform/lti-resource-links-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { insertServiceAccount, updateServiceAccount } from '#/modules/service-accounts/service-accounts-queries';
import { servedUserSelect } from '#/modules/user/helpers/select';
import { usersTable } from '#/modules/user/user-db';
import { readableMembershipsWhere } from '#/permissions/readable-people';
import type { ChannelRef, OrderDirection } from '#/schemas/common-schemas';
import { getOrderColumns } from '#/utils/order-column';

const { secretHash: _secretHash, ltiToolConfig, initiateLoginUri, jwksUri, ...clientColumns } = getColumns(oauthClientsTable);

/** Each query keeps LTI registrations only, whose login and key set URLs `oauth_clients_lti_check` requires. */
const installationSelect = {
  account: serviceAccountsTable,
  installation: ltiInstallationsTable,
  client: {
    ...clientColumns,
    ltiToolConfig: sql<LtiToolConfig>`${ltiToolConfig}`,
    initiateLoginUri: sql<string>`${initiateLoginUri}`,
    jwksUri: sql<string>`${jwksUri}`,
  },
};

const installationJoin = (ctx: DbContext) =>
  ctx.var.db
    .select(installationSelect)
    .from(serviceAccountsTable)
    .innerJoin(ltiInstallationsTable, eq(ltiInstallationsTable.serviceAccountId, serviceAccountsTable.id))
    .innerJoin(oauthClientsTable, eq(oauthClientsTable.id, serviceAccountsTable.oauthClientId));

/** An installation's service account, LTI side row and registration. */
export type LtiInstallationRecord = Awaited<ReturnType<typeof installationJoin>>[number];

/** The tenant's LTI installations, by creation in `direction`. */
export async function findLtiInstallations(
  ctx: DbContext,
  { tenantId, direction }: { tenantId: string; direction: OrderDirection },
): Promise<LtiInstallationRecord[]> {
  const orderBy = getOrderColumns({
    field: 'createdAt',
    direction,
    columns: { createdAt: ltiInstallationsTable.createdAt },
    tieBreaker: ltiInstallationsTable.serviceAccountId,
  });
  return installationJoin(ctx)
    .where(and(eq(serviceAccountsTable.tenantId, tenantId), isNotNull(ltiToolConfig)))
    .orderBy(...orderBy);
}

/**
 * An LTI registration's installation in the registration's own tenant; undefined for any other client.
 * `service_accounts_oauth_client_idx` holds one installation per client and tenant.
 */
export async function findLtiInstallationByClient(ctx: DbContext, { clientId }: { clientId: string }): Promise<LtiInstallationRecord | undefined> {
  const rows = await installationJoin(ctx).where(
    and(eq(oauthClientsTable.id, clientId), eq(serviceAccountsTable.tenantId, oauthClientsTable.tenantId), isNotNull(ltiToolConfig)),
  );
  return rows.at(0);
}

/** One installation of the tenant with its registration; undefined when the tenant has no such installation. */
export async function findLtiInstallation(
  ctx: DbContext,
  { id, tenantId }: { id: string; tenantId: string },
): Promise<LtiInstallationRecord | undefined> {
  const rows = await installationJoin(ctx).where(
    and(eq(serviceAccountsTable.id, id), eq(serviceAccountsTable.tenantId, tenantId), isNotNull(ltiToolConfig)),
  );
  return rows.at(0);
}

/** Locks the installation's service account row: its approval, update and delete run one after the other. */
export async function lockLtiInstallation(
  ctx: DbContext,
  { id, tenantId }: { id: string; tenantId: string },
): Promise<LtiInstallationRecord | undefined> {
  const rows = await installationJoin(ctx)
    .where(and(eq(serviceAccountsTable.id, id), eq(serviceAccountsTable.tenantId, tenantId), isNotNull(ltiToolConfig)))
    .for('update', { of: serviceAccountsTable });
  return rows.at(0);
}

interface InsertLtiToolRegistrationOpts {
  client: typeof oauthClientsTable.$inferInsert & { tenantId: string; ltiToolConfig: LtiToolConfig };
  organizationId: string;
}

/**
 * Stores an LTI tool's registration, private to its tenant, with its pending installation.
 * @returns The installation's service account.
 */
export async function insertLtiToolRegistration(ctx: DbContext, { client, organizationId }: InsertLtiToolRegistrationOpts) {
  return writeTransaction(ctx, async (txCtx) => {
    const tx = txCtx.var.db;
    await tx.insert(oauthClientsTable).values(client);
    const role = hierarchy.getLeastPrivilegedRole('organization');
    const account = await insertServiceAccount(txCtx, {
      values: {
        tenantId: client.tenantId,
        name: client.name,
        status: 'pending',
        bindings: [{ channelType: 'organization', channelId: organizationId, organizationId, role }],
        oauthClientId: client.id,
        createdBy: client.createdBy,
      },
    });
    await tx.insert(ltiInstallationsTable).values({ serviceAccountId: account.id, createdBy: client.createdBy });
    return account;
  });
}

/**
 * Approves an installation inside the caller's transaction; its grants stay empty until `updateLtiInstallation`.
 * @returns What the two rows were set to.
 */
export async function approveLtiInstallation(ctx: DbContext, { id, tenantId, by }: { id: string; tenantId: string; by: ActorId }) {
  const stamps = updateStamps(by);
  const decision = { approvedAt: stamps.updatedAt, approvedBy: stamps.updatedBy, ...stamps };
  await updateServiceAccount(ctx, { id, tenantId, values: { status: 'active' }, by, at: stamps.updatedAt });
  await ctx.var.db.update(ltiInstallationsTable).set(decision).where(eq(ltiInstallationsTable.serviceAccountId, id));
  return { stamps, decision };
}

/**
 * Replaces the given grants of an installation; its tabs in a channel type taken away stay but stop opening.
 * @returns What the side row was set to.
 */
export async function updateLtiInstallation(
  ctx: DbContext,
  { id, releasedFields, grantedScopes, channelTypes, by }: UpdateLtiInstallationInput & { id: string; by: ActorId },
) {
  const values = {
    ...(releasedFields && { releasedFields: [...new Set(releasedFields)] }),
    ...(grantedScopes && { grantedScopes: [...new Set(grantedScopes)] }),
    ...(channelTypes && { channelTypes: [...new Set(channelTypes)] }),
    ...updateStamps(by),
  };
  await ctx.var.db.update(ltiInstallationsTable).set(values).where(eq(ltiInstallationsTable.serviceAccountId, id));
  return values;
}

/** Deletes a registration private to the tenant. The service account that installs it and its side row cascade. */
export async function deleteTenantLtiRegistration(ctx: DbContext, { id, tenantId }: { id: string; tenantId: string }) {
  await writeTransaction(ctx, (txCtx) =>
    txCtx.var.db.delete(oauthClientsTable).where(and(eq(oauthClientsTable.id, id), eq(oauthClientsTable.tenantId, tenantId))),
  );
}

type FindLtiResourceLinksOpts = { tenantId: string; direction: OrderDirection } & (
  | { channelId: string }
  | { installationId: string; organizationId: string }
);

/** The resource links in one channel, or those of one installation in an organization, by creation in `direction`. */
export async function findLtiResourceLinks(ctx: DbContext, { tenantId, direction, ...where }: FindLtiResourceLinksOpts) {
  const orderBy = getOrderColumns({
    field: 'createdAt',
    direction,
    columns: { createdAt: ltiResourceLinksTable.createdAt },
    tieBreaker: ltiResourceLinksTable.id,
  });
  const placedBy =
    'channelId' in where
      ? eq(ltiResourceLinksTable.channelId, where.channelId)
      : and(eq(ltiResourceLinksTable.installationId, where.installationId), eq(ltiResourceLinksTable.organizationId, where.organizationId));
  return ctx.var.db
    .select()
    .from(ltiResourceLinksTable)
    .where(and(eq(ltiResourceLinksTable.tenantId, tenantId), placedBy))
    .orderBy(...orderBy);
}

/** A channel's resource links, each with the facts `ltiTabRefusal` reads and its LTI tool's name. */
export async function findLtiChannelTabs(
  ctx: DbContext,
  { tenantId, channelId, direction }: { tenantId: string; channelId: string; direction: OrderDirection },
) {
  const orderBy = getOrderColumns({
    field: 'createdAt',
    direction,
    columns: { createdAt: ltiResourceLinksTable.createdAt },
    tieBreaker: ltiResourceLinksTable.id,
  });
  return ctx.var.db
    .select({
      resourceLink: ltiResourceLinksTable,
      account: { status: serviceAccountsTable.status },
      installation: { channelTypes: ltiInstallationsTable.channelTypes },
      client: { name: oauthClientsTable.name },
    })
    .from(ltiResourceLinksTable)
    .innerJoin(serviceAccountsTable, eq(serviceAccountsTable.id, ltiResourceLinksTable.installationId))
    .innerJoin(ltiInstallationsTable, eq(ltiInstallationsTable.serviceAccountId, ltiResourceLinksTable.installationId))
    .innerJoin(oauthClientsTable, eq(oauthClientsTable.id, serviceAccountsTable.oauthClientId))
    .where(and(eq(ltiResourceLinksTable.tenantId, tenantId), eq(ltiResourceLinksTable.channelId, channelId)))
    .orderBy(...orderBy);
}

/** One resource link of the organization; undefined when it has none of that id. */
export async function findLtiResourceLink(ctx: DbContext, { id, organizationId }: { id: string; organizationId: string }) {
  const rows = await ctx.var.db
    .select()
    .from(ltiResourceLinksTable)
    .where(and(eq(ltiResourceLinksTable.id, id), eq(ltiResourceLinksTable.organizationId, organizationId)));
  return rows.at(0);
}

interface FindLtiMembersOpts extends ChannelRef {
  organizationId: string;
  /** A person shows only when this access reads one of their membership rows (`readableMembershipsWhere`). */
  access: Access<ActorBinding>;
  /** The id the people follow; from the first when omitted. */
  after?: string;
  limit: number;
}

/**
 * A channel's people in order of id: an order by name or address would tell an LTI tool what is not released.
 * Each person's address comes only once proven.
 */
export async function findLtiMembers(ctx: DbContext, { organizationId, channelType, channelId, access, after, limit }: FindLtiMembersOpts) {
  const { id, name, givenName, familyName, email, thumbnailUrl } = servedUserSelect;
  const readable = ctx.var.db
    .select({ userId: membershipsTable.userId })
    .from(membershipsTable)
    .where(readableMembershipsWhere(access, [organizationId]));
  return ctx.var.db
    .select({ id, name, givenName, familyName, email, thumbnailUrl, role: membershipsTable.role })
    .from(usersTable)
    .innerJoin(membershipsTable, eq(membershipsTable.userId, usersTable.id))
    .where(
      and(
        eq(membershipsTable.organizationId, organizationId),
        eq(membershipsTable.channelType, channelType),
        eq(membershipsTable.channelId, channelId),
        inArray(usersTable.id, readable),
        after ? gt(usersTable.id, after) : undefined,
      ),
    )
    .orderBy(asc(usersTable.id))
    .limit(limit);
}

export async function insertLtiResourceLink(ctx: DbContext, { values }: { values: InsertLtiResourceLinkModel }) {
  const [inserted] = await ctx.var.db.insert(ltiResourceLinksTable).values(values).returning();
  return inserted;
}

export async function updateLtiResourceLink(
  ctx: DbContext,
  { id, values, by }: { id: string; values: Partial<Pick<InsertLtiResourceLinkModel, 'enabled' | 'audience'>>; by: ActorId },
) {
  const rows = await ctx.var.db
    .update(ltiResourceLinksTable)
    .set({ ...values, ...updateStamps(by) })
    .where(eq(ltiResourceLinksTable.id, id))
    .returning();
  return rows.at(0);
}

export async function deleteLtiResourceLink(ctx: DbContext, { id }: { id: string }) {
  await ctx.var.db.delete(ltiResourceLinksTable).where(eq(ltiResourceLinksTable.id, id));
}

/** A resource link with its installation and registration. */
export type LaunchTarget = LtiInstallationRecord & { resourceLink: LtiResourceLinkModel };

/**
 * A resource link, of the organization when `organizationId` is given, with its installation and registration;
 * undefined when the link or its installation is gone.
 */
export async function findLtiLaunchTarget(
  ctx: DbContext,
  { resourceLinkId, organizationId }: { resourceLinkId: string; organizationId?: string },
): Promise<LaunchTarget | undefined> {
  const rows = await ctx.var.db
    .select({ resourceLink: ltiResourceLinksTable, ...installationSelect })
    .from(ltiResourceLinksTable)
    .innerJoin(
      serviceAccountsTable,
      and(eq(serviceAccountsTable.id, ltiResourceLinksTable.installationId), eq(serviceAccountsTable.tenantId, ltiResourceLinksTable.tenantId)),
    )
    .innerJoin(ltiInstallationsTable, eq(ltiInstallationsTable.serviceAccountId, serviceAccountsTable.id))
    .innerJoin(oauthClientsTable, eq(oauthClientsTable.id, serviceAccountsTable.oauthClientId))
    .where(
      and(
        eq(ltiResourceLinksTable.id, resourceLinkId),
        organizationId ? eq(ltiResourceLinksTable.organizationId, organizationId) : undefined,
        isNotNull(ltiToolConfig),
      ),
    );
  return rows.at(0);
}

/** An LTI registration by its `client_id`, with the URLs a launch may go to; undefined for any other client. */
export async function findLtiRegistration(ctx: DbContext, { clientId }: { clientId: string }) {
  const rows = await ctx.var.db
    .select(installationSelect.client)
    .from(oauthClientsTable)
    .where(and(eq(oauthClientsTable.id, clientId), isNotNull(ltiToolConfig)));
  return rows.at(0);
}

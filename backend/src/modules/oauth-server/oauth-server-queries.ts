// review:unreviewed

import { and, eq, inArray, sql } from 'drizzle-orm';
import { isUuid } from 'shared/utils/entity-id';
import type { DbContext } from '#/core/context';
import { actorsTable } from '#/modules/actors/actors-db';
import type { AuthMethod, StepUpProof } from '#/modules/auth/core';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { oidcPayloadsTable } from '#/modules/oauth-server/oidc-payloads-db';
import type { ResourceRef } from '#/modules/oauth-server/resources';
import { organizationsTable } from '#/modules/organization/organization-db';
import { creationOrder } from '#/utils/order-column';

/**
 * The organization a consent page names: for the tenant's API its organization, for an MCP endpoint the organization
 * the resource names when it is the tenant's and the user is a member of it.
 * The caller has checked that the user is a member of the tenant.
 * @returns The organization's name, or null when the resource names none of the tenant's.
 */
export async function findConsentOrganizationName(
  ctx: DbContext,
  { userId, resource }: { userId: string; resource: ResourceRef },
): Promise<string | null> {
  if (resource.type === 'api') {
    const rows = await ctx.var.db
      .select({ name: organizationsTable.name })
      .from(organizationsTable)
      .where(eq(organizationsTable.tenantId, resource.tenantId))
      .limit(1);
    return rows.at(0)?.name ?? null;
  }
  // The resource grammar accepts any path segment as the organization id; only a uuid names an organization.
  if (!isUuid(resource.organizationId)) return null;
  const rows = await ctx.var.db
    .select({ name: organizationsTable.name })
    .from(organizationsTable)
    .innerJoin(membershipsTable, and(eq(membershipsTable.organizationId, organizationsTable.id), eq(membershipsTable.userId, userId)))
    .where(and(eq(organizationsTable.id, resource.organizationId), eq(organizationsTable.tenantId, resource.tenantId)))
    .limit(1);
  return rows.at(0)?.name ?? null;
}

/** A user's grants, oldest first, each with its client's name; null for a client that is not registered. */
export async function findGrantsByUser(ctx: DbContext, { userId }: { userId: string }) {
  return ctx.var.db
    .select({ row: oidcPayloadsTable, clientName: oauthClientsTable.name })
    .from(oidcPayloadsTable)
    .leftJoin(oauthClientsTable, eq(oauthClientsTable.id, sql`${oidcPayloadsTable.payload}->>'clientId'`))
    .where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.accountId, userId)))
    .orderBy(...creationOrder(oidcPayloadsTable, 'asc'));
}

/** The grant's id while the grant exists and belongs to the user; undefined otherwise. */
export async function findGrantByUser(ctx: DbContext, { grantId, userId }: { grantId: string; userId: string }) {
  const rows = await ctx.var.db
    .select({ id: oidcPayloadsTable.id })
    .from(oidcPayloadsTable)
    .where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.id, grantId), eq(oidcPayloadsTable.accountId, userId)))
    .limit(1);
  return rows.at(0);
}

/** The user's bindings version while the grant exists, read at each use of a person's token; undefined otherwise. */
export async function findActiveGrantBindings(ctx: DbContext, { grantId, userId }: { grantId: string; userId: string }) {
  // The `accountId` text column holds a user id, which makes the `::uuid` cast in the join safe.
  const rows = await ctx.var.db
    .select({ bindingsVersion: actorsTable.bindingsVersion })
    .from(oidcPayloadsTable)
    .innerJoin(actorsTable, eq(actorsTable.id, sql`${oidcPayloadsTable.accountId}::uuid`))
    .where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.id, grantId), eq(oidcPayloadsTable.accountId, userId)))
    .limit(1);
  return rows.at(0);
}

/** Deletes a user's provider sessions in every browser; their grants and refresh tokens stay. */
export async function deleteProviderSessionsByUser(ctx: DbContext, { userId }: { userId: string }): Promise<void> {
  await ctx.var.db.delete(oidcPayloadsTable).where(and(eq(oidcPayloadsTable.type, 'Session'), eq(oidcPayloadsTable.accountId, userId)));
}

interface DeleteProviderSessionOpts {
  /** The session's id, which its `_session` cookie carries. */
  id: string;
}

/** One provider session. */
export async function deleteProviderSession(ctx: DbContext, { id }: DeleteProviderSessionOpts): Promise<void> {
  await ctx.var.db.delete(oidcPayloadsTable).where(and(eq(oidcPayloadsTable.type, 'Session'), eq(oidcPayloadsTable.id, id)));
}

/** Deletes everything the provider holds for these users. */
export async function deleteProviderRowsByUsers(ctx: DbContext, { userIds }: { userIds: string[] }): Promise<void> {
  if (userIds.length) await ctx.var.db.delete(oidcPayloadsTable).where(inArray(oidcPayloadsTable.accountId, userIds));
}

/** Deletes the grant and every token issued under it in the caller's transaction; the client must ask again. */
export async function deleteGrantWithTokens(ctx: DbContext, { grantId }: { grantId: string }): Promise<string | null> {
  await ctx.var.db.delete(oidcPayloadsTable).where(eq(oidcPayloadsTable.grantId, grantId));
  return deleteGrant(ctx, { grantId });
}

/**
 * The Grant row alone, for when the provider deletes the grant's tokens itself.
 * @returns The user the grant belonged to, or null when there was no such grant.
 */
export async function deleteGrant(ctx: DbContext, { grantId }: { grantId: string }): Promise<string | null> {
  const [grant] = await ctx.var.db
    .delete(oidcPayloadsTable)
    .where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.id, grantId)))
    .returning({ accountId: oidcPayloadsTable.accountId });
  return grant?.accountId ?? null;
}

interface StampGrantSignInOpts {
  grantId: string;
  /** How the person signed in to the session that consented, and through which SSO connection. */
  authMethod: AuthMethod;
  connectionId: string | null;
  /** The session's step-up proof at consent, and when that proof was made (an ISO timestamp). */
  proof: StepUpProof | null;
  authTime: string | null;
}

/** Stamps the grant with how its consenting session signed in and was proven; a later consent replaces the stamp. */
export async function stampGrantSignIn(ctx: DbContext, { grantId, authMethod, connectionId, proof, authTime }: StampGrantSignInOpts): Promise<void> {
  const stamp = { authMethod, connectionId, proof, authTime };
  await ctx.var.db
    .update(oidcPayloadsTable)
    .set({ payload: sql`${oidcPayloadsTable.payload} || ${JSON.stringify(stamp)}::jsonb` })
    .where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.id, grantId)));
}

/** The sign-in facts stamped on a grant; nulls for a grant consented before the stamp existed. */
export async function findGrantSignIn(ctx: DbContext, { grantId }: { grantId: string }) {
  const [row] = await ctx.var.db
    .select({
      authMethod: sql<AuthMethod | null>`${oidcPayloadsTable.payload} ->> 'authMethod'`,
      connectionId: sql<string | null>`${oidcPayloadsTable.payload} ->> 'connectionId'`,
      proof: sql<StepUpProof | null>`${oidcPayloadsTable.payload} ->> 'proof'`,
      authTime: sql<string | null>`${oidcPayloadsTable.payload} ->> 'authTime'`,
    })
    .from(oidcPayloadsTable)
    .where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.id, grantId)))
    .limit(1);
  return row ?? { authMethod: null, connectionId: null, proof: null, authTime: null };
}

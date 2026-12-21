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
 * Resolves the organization name shown on the consent page (caller must verify tenant membership).
 * @returns Organization name for the API or MCP resource, or null if not found or not accessible.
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
  // Guard the UUID column; resource paths accept arbitrary segments.
  if (!isUuid(resource.organizationId)) return null;
  const rows = await ctx.var.db
    .select({ name: organizationsTable.name })
    .from(organizationsTable)
    .innerJoin(membershipsTable, and(eq(membershipsTable.organizationId, organizationsTable.id), eq(membershipsTable.userId, userId)))
    .where(and(eq(organizationsTable.id, resource.organizationId), eq(organizationsTable.tenantId, resource.tenantId)))
    .limit(1);
  return rows.at(0)?.name ?? null;
}

/** Lists a user's OAuth grants oldest-first with registered client names (null for CIMD clients). */
export async function findGrantsByUser(ctx: DbContext, { userId }: { userId: string }) {
  return ctx.var.db
    .select({ row: oidcPayloadsTable, clientName: oauthClientsTable.name })
    .from(oidcPayloadsTable)
    .leftJoin(oauthClientsTable, eq(oauthClientsTable.id, sql`${oidcPayloadsTable.payload}->>'clientId'`))
    .where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.accountId, userId)))
    .orderBy(...creationOrder(oidcPayloadsTable, 'asc'));
}

/** Finds a grant id owned by `userId`, or undefined if not found. */
export async function findGrantByUser(ctx: DbContext, { grantId, userId }: { grantId: string; userId: string }) {
  const rows = await ctx.var.db
    .select({ id: oidcPayloadsTable.id })
    .from(oidcPayloadsTable)
    .where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.id, grantId), eq(oidcPayloadsTable.accountId, userId)))
    .limit(1);
  return rows.at(0);
}

/** Returns the user's `bindingsVersion` for an active grant, or undefined if revoked. */
export async function findActiveGrantBindings(ctx: DbContext, { grantId, userId }: { grantId: string; userId: string }) {
  // `accountId` stores a user UUID string, making the `::uuid` join cast safe.
  const rows = await ctx.var.db
    .select({ bindingsVersion: actorsTable.bindingsVersion })
    .from(oidcPayloadsTable)
    .innerJoin(actorsTable, eq(actorsTable.id, sql`${oidcPayloadsTable.accountId}::uuid`))
    .where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.id, grantId), eq(oidcPayloadsTable.accountId, userId)))
    .limit(1);
  return rows.at(0);
}

/** Deletes all OIDC browser sessions for a user while keeping grants and refresh tokens. */
export async function deleteProviderSessionsByUser(ctx: DbContext, { userId }: { userId: string }): Promise<void> {
  await ctx.var.db.delete(oidcPayloadsTable).where(and(eq(oidcPayloadsTable.type, 'Session'), eq(oidcPayloadsTable.accountId, userId)));
}

interface DeleteProviderSessionOpts {
  /** OIDC session id from the `_session` cookie. */
  id: string;
}

/** Deletes a single OIDC browser session by id. */
export async function deleteProviderSession(ctx: DbContext, { id }: DeleteProviderSessionOpts): Promise<void> {
  await ctx.var.db.delete(oidcPayloadsTable).where(and(eq(oidcPayloadsTable.type, 'Session'), eq(oidcPayloadsTable.id, id)));
}

/** Deletes all OIDC payload rows belonging to `userIds`. */
export async function deleteProviderRowsByUsers(ctx: DbContext, { userIds }: { userIds: string[] }): Promise<void> {
  if (userIds.length) await ctx.var.db.delete(oidcPayloadsTable).where(inArray(oidcPayloadsTable.accountId, userIds));
}

/** Deletes a grant and all tokens issued under it within the caller's transaction. */
export async function deleteGrantWithTokens(ctx: DbContext, { grantId }: { grantId: string }): Promise<string | null> {
  await ctx.var.db.delete(oidcPayloadsTable).where(eq(oidcPayloadsTable.grantId, grantId));
  return deleteGrant(ctx, { grantId });
}

/**
 * Deletes only the Grant row (used when oidc-provider revokes associated tokens itself).
 * @returns The grant's `accountId`, or null if no grant matched.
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
  authMethod: AuthMethod;
  connectionId: string | null;
  proof: StepUpProof | null;
  /** ISO timestamp of the step-up proof at consent. */
  authTime: string | null;
}

/** Records sign-in method, SSO connection, and step-up proof on a grant payload. */
export async function stampGrantSignIn(ctx: DbContext, { grantId, authMethod, connectionId, proof, authTime }: StampGrantSignInOpts): Promise<void> {
  const stamp = { authMethod, connectionId, proof, authTime };
  await ctx.var.db
    .update(oidcPayloadsTable)
    .set({ payload: sql`${oidcPayloadsTable.payload} || ${JSON.stringify(stamp)}::jsonb` })
    .where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.id, grantId)));
}

/** Reads recorded sign-in metadata from a grant payload, returning nulls if absent. */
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

// review:unreviewed

import { hierarchy } from 'shared';
import { AppError } from '#/core/app-error';
import type { DbContext, UserContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { admissionRejection } from '#/middlewares/guard/admitted-bindings';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { deleteInvitationTokens } from '#/modules/auth/core';
import { resolveEntity } from '#/modules/entities/entities-queries';
import type { InvitationModel } from '#/modules/memberships/invitations-db';
import {
  collectInvitations,
  declineInvitation,
  deleteInvitations,
  findCollectableInvitation,
  findPendingInvitationForUser,
} from '#/modules/memberships/invitations-queries';
import { lockMembershipsOfUsers } from '#/modules/memberships/memberships-queries';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { findOrganizationById } from '#/modules/organization/organization-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRejectionError } from '#/modules/tenants/tenant-serving';
import { isProvenAccount } from '#/modules/user/user-queries';
import { isChannelOrAncestorArchived } from '#/permissions/archive';
import { channelBaseSchema } from '#/schemas/entity-base';
import { log } from '#/utils/logger';
import { pick } from '#/utils/pick';

/** The request fields an invitation decision reads; a sign-in builds it before the user has a session. */
export interface InvitationDecisionContext {
  var: Pick<UserContext['var'], 'db' | 'user'> & Partial<Pick<UserContext['var'], 'session'>>;
}

/** Reads the invitation a decision is for; `forUpdate` locks it until the enclosing transaction ends. */
type InvitationLookup = (ctx: DbContext, forUpdate: boolean) => Promise<InvitationModel | undefined>;

interface AcceptPath {
  lookup: InvitationLookup;
  /** The rejection when the locked read finds the invitation gone. */
  onMissing: () => AppError;
  /** Writes under the invitation's lock. */
  collect?: (ctx: DbContext, invitation: InvitationModel) => Promise<unknown>;
}

const notFound = (id: string) => new AppError(404, 'not_found', 'warn', { meta: { resource: 'invitation', id } });

/** Locks the invitee's memberships before the invitation row: every membership write keeps that order. */
const acceptInvitation = async (ctx: InvitationDecisionContext, read: InvitationModel, { lookup, onMissing, collect }: AcceptPath) => {
  const userId = ctx.var.user.id;
  await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const held = await lockMembershipsOfUsers(txCtx, { userIds: [userId], organizationId: read.organizationId });
    const invitation = await lookup(txCtx, true);
    if (!invitation) throw onMissing();
    await collect?.(txCtx, invitation);

    // A role the configuration dropped since the invite is given to nobody.
    const declared: readonly string[] = hierarchy.getRoles(invitation.channelType);
    if (!declared.includes(invitation.role)) throw new AppError(400, 'invalid_role', 'warn', { entityType: invitation.channelType });

    const { channelType, channelId, organizationId } = invitation;
    const entity = await resolveEntity(txCtx, { entityType: channelType, identifier: channelId, organizationId });
    if (!entity) throw new AppError(404, 'not_found', 'error', { entityType: channelType });
    // The invitation waits for the unarchive.
    if (await isChannelOrAncestorArchived(txCtx, entity)) throw new AppError(403, 'channel_archived', 'warn', { entityType: channelType });

    // Already a member, by the rows just locked: the invitation is spent, and the membership keeps its role.
    const alreadyMember = held.some((m) => m.channelId === channelId);

    const activatedMemberships = alreadyMember
      ? []
      : await insertMemberships(txCtx, { items: [{ entity, userId, role: invitation.role, createdBy: invitation.createdBy }] });

    // The emailed links go with the row: they have no further use once the invitation is decided.
    await deleteInvitations(txCtx, { ids: [invitation.id] });

    log.info('Membership accepted', { ids: activatedMemberships.map((m) => m.id), alreadyMember });
  });
};

/** The invitee may have declined and is no member: the response carries the organization, never its settings or writers. */
const returnedOrganization = async (ctx: DbContext, invitation: InvitationModel) => {
  const organization = await findOrganizationById(ctx, { id: invitation.organizationId });
  if (!organization) throw new AppError(404, 'not_found', 'error', { entityType: 'organization' });
  return pick(organization, channelBaseSchema.keyof().options);
};

const acceptVia = async (ctx: InvitationDecisionContext, invitationId: string, path: AcceptPath) => {
  const userId = ctx.var.user.id;
  if (!(await isProvenAccount(ctx, { userId }))) throw new AppError(403, 'anonymous_account', 'warn', { meta: { resource: 'invitation' } });

  const invitation = await path.lookup(ctx, false);
  if (!invitation) throw notFound(invitationId);

  const { session } = ctx.var;
  const signIn = session && { id: userId, authMethod: session.authMethod, connectionId: session.connectionId };
  const rejection = await admissionRejection(ctx, await loadTenant(invitation.organizationId), signIn);
  if (rejection) throw tenantRejectionError(rejection);

  await acceptInvitation(ctx, invitation, path);
  invalidateCache.user(userId);
  return returnedOrganization(ctx, invitation);
};

/**
 * Accepts an invitation bound to the signed-in user; its emailed links stop working.
 * @throws AppError 404 `not_found` alike for a missing, draft, declined or another user's invitation.
 * @throws AppError 403 `channel_archived` for a channel archived or below an archived one.
 * @throws AppError 403 `anonymous_account` for an account without a proven address.
 * @throws AppError 400 `invalid_role` for a role its channel no longer declares.
 * @throws AppError 403 from `tenantRejectionError` when the tenant rejects the user now: an accept into it seats no one.
 */
export const acceptInvitationOp = (ctx: InvitationDecisionContext, invitationId: string) => {
  const userId = ctx.var.user.id;
  return acceptVia(ctx, invitationId, {
    lookup: (lookupCtx, forUpdate) => findPendingInvitationForUser(lookupCtx, { id: invitationId, userId, forUpdate }),
    onMissing: () => notFound(invitationId),
  });
};

/**
 * Accepts an invitation through its emailed token, binding an unbound one to the signed-in user: only a caller who
 * proved the token may decide an unbound invitation (GHSA-fmh4-wcc4-5jm3).
 * @throws what `acceptInvitationOp` throws, and AppError 409 `user_mismatch` when another account binds it first.
 */
export const acceptInvitationByTokenOp = (ctx: InvitationDecisionContext, invitationId: string) => {
  const userId = ctx.var.user.id;
  return acceptVia(ctx, invitationId, {
    lookup: (lookupCtx, forUpdate) => findCollectableInvitation(lookupCtx, { id: invitationId, userId, forUpdate }),
    // Of two accounts racing for the same unbound invitation, the one that locks it first binds it and wins.
    onMissing: () => new AppError(409, 'user_mismatch', 'warn', { meta: { id: invitationId } }),
    collect: (txCtx, invitation) => collectInvitations(txCtx, { ids: [invitation.id], userId }),
  });
};

/**
 * Declines an invitation bound to the signed-in user; its emailed links stop working.
 * @throws AppError 404 `not_found` alike for a missing, draft, declined or another user's invitation.
 */
export async function declineInvitationOp(ctx: InvitationDecisionContext, invitationId: string) {
  const userId = ctx.var.user.id;
  const invitation = await findPendingInvitationForUser(ctx, { id: invitationId, userId, forUpdate: false });
  if (!invitation) throw notFound(invitationId);

  await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    // An accept that committed since the read spent the invitation: nothing is left to decline.
    if (!(await declineInvitation(txCtx, { id: invitation.id, userId }))) throw notFound(invitationId);
    await deleteInvitationTokens(txCtx, { invitationIds: [invitation.id] });
  });
  return returnedOrganization(ctx, invitation);
}

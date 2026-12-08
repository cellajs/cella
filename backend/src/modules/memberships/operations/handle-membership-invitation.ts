import { buildSubjectFromEntity, hierarchy } from 'shared';
import type { DbContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import type { MembershipEntity } from '#/lib/module';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { deleteInvitationTokens, findSystemPowerHolders } from '#/modules/auth/core';
import { resolveEntity } from '#/modules/entities/entities-queries';
import type { InvitationModel } from '#/modules/memberships/invitations-db';
import {
  bindInvitations,
  declineInvitation,
  deleteInvitations,
  findClaimableInvitation,
  findPendingInvitationForUser,
} from '#/modules/memberships/invitations-queries';
import { clearBroughtAlong, lockMembershipsOfUsers } from '#/modules/memberships/memberships-queries';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusal, tenantRefusalError } from '#/modules/tenants/tenant-serving';
import { isProvenAccount } from '#/modules/user/user-queries';
import { accessFrom } from '#/permissions/access';
import { assertNotArchived } from '#/permissions/archive';
import { mayInvite } from '#/permissions/role-grant';
import { channelBaseSchema } from '#/schemas/entity-base';
import { log } from '#/utils/logger';
import { pick } from '#/utils/pick';

/** What answering an invitation reads of the user's request; a sign-in builds it before the user has a session. */
export type InvitationAnswerContext = {
  var: Pick<UserContext['var'], 'db' | 'user' | 'memberships'> & Partial<Pick<UserContext['var'], 'refusedTenants'>>;
};

interface HandleMembershipInvitationOpts {
  /**
   * The caller proved possession of the invitation's emailed token. Only then may an invitation not yet bound to a
   * user be answered; by id alone an invitation stays answerable by its bound user only (GHSA-fmh4-wcc4-5jm3).
   */
  viaToken?: boolean;
}

/**
 * Whether the invitation's sender may still invite at its role (`mayInvite`), judged without a request: their
 * memberships in the organization as stored, locked with the invitee's until the accept commits, and system power as
 * their account holds it (`findSystemPowerHolders`). A sender whose account is gone may not.
 */
const senderMayInvite = async (ctx: DbContext, invitation: InvitationModel, entity: MembershipEntity, inviteeId: string) => {
  const senderId = invitation.updatedAt === null ? invitation.createdBy : invitation.updatedBy;
  if (!senderId) return false;
  const locked = await lockMembershipsOfUsers(ctx, { userIds: [senderId, inviteeId], organizationId: invitation.organizationId });
  const bindings = locked.filter((binding) => binding.userId === senderId);
  const [power] = await findSystemPowerHolders(ctx, { userIds: [senderId] });
  const access = accessFrom({ var: { actor: { id: senderId, bindings, scopes: null }, isSystemAdmin: power !== undefined } });
  return mayInvite(access, invitation.channelType, entity, invitation.role);
};

/**
 * Answers an invitation for the signed-in user. Accepting makes them a member of its channel, or spends it when they
 * are one already; declining marks it declined. Either way its links go, and the answer is its organization as `ChannelBase`.
 * @throws AppError 404 `not_found` for a missing, held, declined or another user's invitation alike, and for one whose
 * sender may no longer send it (`senderMayInvite`), which the accept deletes, 409 `user_mismatch` when a token accept
 * loses the bind to another account, 403 `channel_archived` for an accept into a channel archived or below an archived
 * one, 403 `anonymous_account` for an accept by an account without a proven address, which binds nothing lasting to itself, 400
 * `invalid_role` for an accept of a role its channel no longer declares, and the 403 of a tenant that refuses the user
 * now (`tenantRefusalError`): an accept into it seats no one.
 */
export async function handleMembershipInvitationOp(
  ctx: InvitationAnswerContext,
  invitationId: string,
  acceptOrDecline: 'accept' | 'decline',
  { viaToken = false }: HandleMembershipInvitationOpts = {},
) {
  const userId = ctx.var.user.id;
  if (acceptOrDecline === 'accept' && !(await isProvenAccount(ctx, { userId }))) {
    throw new AppError(403, 'anonymous_account', 'warn', { meta: { resource: 'invitation' } });
  }

  const invitation = viaToken
    ? await findClaimableInvitation(ctx, { id: invitationId, userId })
    : await findPendingInvitationForUser(ctx, { id: invitationId, userId });

  if (!invitation) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'invitation', id: invitationId } });
  if (acceptOrDecline === 'accept') {
    // A role the configuration dropped since the invite is given to nobody; the inviter may withdraw the invitation.
    const declared: readonly string[] = hierarchy.getRoles(invitation.channelType);
    if (!declared.includes(invitation.role)) throw new AppError(400, 'invalid_role', 'warn', { entityType: invitation.channelType });

    const tenant = await loadTenant(invitation.tenantId);
    const status = tenant ? tenantRefusal(tenant) : 'deleted';
    const refusal = status ? { reason: status } : ctx.var.refusedTenants?.get(invitation.tenantId);
    if (refusal) throw tenantRefusalError(refusal);
  }

  const lapsed = await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    if (acceptOrDecline === 'accept') {
      if (viaToken) {
        // Bind before activating: of two accounts racing for the same unbound invitation, exactly one wins.
        const [bound] = await bindInvitations(txCtx, { ids: [invitation.id], userId });
        if (!bound) throw new AppError(409, 'user_mismatch', 'warn', { meta: { id: invitation.id } });
      }

      const entity = await resolveEntity(txCtx, {
        entityType: invitation.channelType,
        identifier: invitation.channelId,
        tenantId: invitation.tenantId,
      });
      if (!entity) throw new AppError(404, 'not_found', 'error', { entityType: invitation.channelType });
      // Joining is a write to the channel, which its archive or one above it refuses; the invitation waits for the unarchive.
      const archivedChannelIds = await loadArchivedChannelIds(txCtx, { tenantId: invitation.tenantId, organizationId: invitation.organizationId });
      assertNotArchived({ var: { archivedChannelIds } }, 'update', buildSubjectFromEntity(invitation.channelType, entity));

      if (!(await senderMayInvite(txCtx, invitation, entity, userId))) {
        await deleteInvitations(txCtx, { ids: [invitation.id] });
        return true;
      }

      // Invited on another address while already a member: the invitation is spent, and the membership keeps its role
      // as a direct one, which outlasts what brought it along.
      const alreadyMember = ctx.var.memberships.some((m) => m.channelId === invitation.channelId);
      if (alreadyMember) await clearBroughtAlong(txCtx, { userIds: [userId], channelId: invitation.channelId, by: userId });

      const activatedMemberships = alreadyMember
        ? []
        : await insertMemberships(txCtx, { items: [{ entity, userId, role: invitation.role, createdBy: invitation.createdBy }] });

      // The emailed links go with the row: they have no further use once the invitation is answered.
      await deleteInvitations(txCtx, { ids: [invitation.id] });

      log.info('Membership accepted', { ids: activatedMemberships.map((m) => m.id), viaToken, alreadyMember });
    }

    if (acceptOrDecline === 'decline') {
      await declineInvitation(txCtx, { id: invitation.id, userId });
      await deleteInvitationTokens(txCtx, { invitationIds: [invitation.id] });
    }
    return false;
  });
  if (lapsed) {
    log.info('Invitation lapsed at its accept', { id: invitation.id });
    throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'invitation', id: invitationId } });
  }
  if (acceptOrDecline === 'accept') invalidateCache.user(userId);

  const organization = await resolveEntity(ctx, { entityType: 'organization', identifier: invitation.organizationId, tenantId: invitation.tenantId });
  if (!organization) throw new AppError(404, 'not_found', 'error', { entityType: 'organization' });

  // The invitee may have declined and is no member: the answer names the organization, never its settings or writers.
  return pick(organization, channelBaseSchema.keyof().options);
}

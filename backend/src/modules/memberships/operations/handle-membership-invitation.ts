import { hierarchy } from 'shared';
import type { DbContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { admissionRefusal } from '#/middlewares/guard/admitted-bindings';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { deleteInvitationTokens } from '#/modules/auth/core';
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
import { findLapsedInvitations, invitationSenderId } from '#/modules/memberships/operations/drop-lapsed-invitations';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusalError } from '#/modules/tenants/tenant-serving';
import { isProvenAccount } from '#/modules/user/user-queries';
import { archiveClosesJoin } from '#/permissions/archive';
import { channelBaseSchema } from '#/schemas/entity-base';
import { log } from '#/utils/logger';
import { pick } from '#/utils/pick';

/** What answering an invitation reads of the user's request; a sign-in builds it before the user has a session. */
export type InvitationAnswerContext = {
  var: Pick<UserContext['var'], 'db' | 'user' | 'memberships'> & Partial<Pick<UserContext['var'], 'session' | 'isSystemAdmin'>>;
};

interface HandleMembershipInvitationOpts {
  /**
   * The caller proved possession of the invitation's emailed token. Only then may an invitation not yet bound to a
   * user be answered; by id alone an invitation stays answerable by its bound user only (GHSA-fmh4-wcc4-5jm3).
   */
  viaToken?: boolean;
}

/** Reads the invitation an answer is for, `forUpdate` locked until the caller's transaction ends. */
type InvitationLookup = (ctx: DbContext, forUpdate: boolean) => Promise<InvitationModel | undefined>;

const notFound = (id: string) => new AppError(404, 'not_found', 'warn', { meta: { resource: 'invitation', id } });

/**
 * Accepts in one transaction that locks the memberships of the sender and the invitee in the invitation's organization
 * first and the invitation row second, the order every membership write keeps, and judges the sender the locked row
 * names (`findLapsedInvitations`). The sender comes from the row: when the locked row names another one than `read`, the
 * transaction ends with nothing written and runs once more for that sender.
 * @returns Whether the invitation lapsed, which the transaction deleted.
 * @throws AppError 409 `write_conflict` when its sender changed again during that second run.
 */
const acceptInvitation = async (ctx: InvitationAnswerContext, read: InvitationModel, lookup: InvitationLookup, viaToken: boolean) => {
  const userId = ctx.var.user.id;
  let senderId = invitationSenderId(read);
  for (let run = 0; run < 2; run++) {
    const outcome = await baseDb.transaction(async (tx) => {
      const txCtx = { var: { db: tx } };
      const userIds = senderId ? [senderId, userId] : [userId];
      const locked = await lockMembershipsOfUsers(txCtx, { userIds, organizationId: read.organizationId });
      const invitation = await lookup(txCtx, true);
      // Of two accounts racing for the same unbound invitation, the one that locks it first binds it and wins.
      if (!invitation) throw viaToken ? new AppError(409, 'user_mismatch', 'warn', { meta: { id: read.id } }) : notFound(read.id);
      if (invitationSenderId(invitation) !== senderId) return { senderId: invitationSenderId(invitation) };
      if (viaToken) await bindInvitations(txCtx, { ids: [invitation.id], userId });

      // A role the configuration dropped since the invite is given to nobody; the inviter may withdraw the invitation.
      const declared: readonly string[] = hierarchy.getRoles(invitation.channelType);
      if (!declared.includes(invitation.role)) throw new AppError(400, 'invalid_role', 'warn', { entityType: invitation.channelType });

      const { channelType, channelId, tenantId } = invitation;
      const entity = await resolveEntity(txCtx, { entityType: channelType, identifier: channelId, tenantId });
      if (!entity) throw new AppError(404, 'not_found', 'error', { entityType: channelType });
      // The invitation waits for the unarchive.
      if (await archiveClosesJoin(txCtx, entity)) throw new AppError(403, 'channel_archived', 'warn', { entityType: channelType });

      if ((await findLapsedInvitations(txCtx, [{ invitation, channel: entity }], locked)).length) {
        await deleteInvitations(txCtx, { ids: [invitation.id] });
        return { lapsed: true };
      }

      // Invited on another address while already a member: the invitation is spent, and the membership keeps its role
      // as a direct one, which outlasts what brought it along.
      const alreadyMember = ctx.var.memberships.some((m) => m.channelId === channelId);
      if (alreadyMember) await clearBroughtAlong(txCtx, { userIds: [userId], channelId, by: userId });

      const activatedMemberships = alreadyMember
        ? []
        : await insertMemberships(txCtx, { items: [{ entity, userId, role: invitation.role, createdBy: invitation.createdBy }] });

      // The emailed links go with the row: they have no further use once the invitation is answered.
      await deleteInvitations(txCtx, { ids: [invitation.id] });

      log.info('Membership accepted', { ids: activatedMemberships.map((m) => m.id), viaToken, alreadyMember });
      return { lapsed: false };
    });
    if ('lapsed' in outcome) return outcome.lapsed;
    senderId = outcome.senderId;
  }
  throw new AppError(409, 'write_conflict', 'warn', { meta: { resource: 'invitation' } });
};

/**
 * Answers an invitation for the signed-in user. Accepting makes them a member of its channel, or spends it when they
 * are one already; declining marks it declined. Either way its links go, and the answer is its organization as `ChannelBase`.
 * @throws AppError 404 `not_found` for a missing, held, declined or another user's invitation alike, and for one whose
 * sender may no longer send it, which the accept deletes, 409 `user_mismatch` when a token accept loses the bind to
 * another account, 403 `channel_archived` for an accept into a channel archived or below an archived one, 403
 * `anonymous_account` for an accept by an account without a proven address, which binds nothing lasting to itself, 400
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

  const lookup: InvitationLookup = (lookupCtx, forUpdate) =>
    viaToken
      ? findClaimableInvitation(lookupCtx, { id: invitationId, userId, forUpdate })
      : findPendingInvitationForUser(lookupCtx, { id: invitationId, userId, forUpdate });
  const invitation = await lookup(ctx, false);
  if (!invitation) throw notFound(invitationId);

  if (acceptOrDecline === 'accept') {
    const { session, isSystemAdmin = false } = ctx.var;
    const signIn = session && { person: { id: userId, authStrategy: session.authStrategy, connectionId: session.connectionId }, isSystemAdmin };
    const refusal = await admissionRefusal(ctx, await loadTenant(invitation.tenantId), signIn);
    if (refusal) throw tenantRefusalError(refusal);

    if (await acceptInvitation(ctx, invitation, lookup, viaToken)) {
      log.info('Invitation lapsed at its accept', { id: invitation.id });
      throw notFound(invitationId);
    }
    invalidateCache.user(userId);
  } else {
    await baseDb.transaction(async (tx) => {
      const txCtx = { var: { db: tx } };
      await declineInvitation(txCtx, { id: invitation.id, userId });
      await deleteInvitationTokens(txCtx, { invitationIds: [invitation.id] });
    });
  }

  const organization = await resolveEntity(ctx, { entityType: 'organization', identifier: invitation.organizationId, tenantId: invitation.tenantId });
  if (!organization) throw new AppError(404, 'not_found', 'error', { entityType: 'organization' });

  // The invitee may have declined and is no member: the answer names the organization, never its settings or writers.
  return pick(organization, channelBaseSchema.keyof().options);
}

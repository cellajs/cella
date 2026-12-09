import type { z } from '@hono/zod-openapi';
import { checkRoleAssignment, type EntityRole, rowToCheck } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { channelIdColumnsOf, isHeldInvitation } from '#/modules/memberships/helpers/membership-helpers';
import { membershipShownTo } from '#/modules/memberships/helpers/select';
import type { invitationsTable } from '#/modules/memberships/invitations-db';
import { insertInvitations, reissueInvitations } from '#/modules/memberships/invitations-queries';
import { clearBroughtAlong } from '#/modules/memberships/memberships-queries';
import type { membershipCreateBodySchema } from '#/modules/memberships/memberships-schema';
import { emailWithinCaps } from '#/modules/memberships/operations/email-invitations';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { hasFreeSeats } from '#/modules/memberships/operations/organization-seats';
import { type PlannedAddress, planInvites, toInviteOutcome } from '#/modules/memberships/operations/plan-invites';
import { sendMemberAddedEmails } from '#/modules/memberships/operations/send-invitation-emails';
import { refundInvitationEmails, takeInvitationEmails } from '#/modules/memberships/operations/take-invitation-emails';
import { requireTenantInvites } from '#/modules/tenants/tenant-restrictions';
import { accessFrom } from '#/permissions/access';
import { type ManageMembersContext, mayInvite, requireMemberManagement } from '#/permissions/role-assignment';
import type { channelRefSchema } from '#/schemas';
import { log } from '#/utils/logger';

type CreateMembershipsInput = z.infer<typeof membershipCreateBodySchema> & z.infer<typeof channelRefSchema>;

type Planned<O extends PlannedAddress['outcome']> = Extract<PlannedAddress, { outcome: O }>;

/** Also locks the members of `userIds`; `mayInvite` covers the roles an accept brings along above the channel. */
const requireInviteAllowed = async (ctx: ManageMembersContext, channel: z.infer<typeof channelRefSchema>, role: EntityRole, userIds?: string[]) => {
  const managed = await requireMemberManagement(ctx, channel, [role], 'update', { userIds });
  if (!mayInvite(accessFrom(managed.stored), channel.channelType, managed.entity, role))
    throw new AppError(403, 'forbidden', 'warn', { entityType: channel.channelType, meta: { reason: 'role_exceeds_actor', role } });
  return managed;
};

/**
 * Invites each address as its plan says, for an inviter who may update the channel and read its people.
 * An earlier invitation at a role the inviter may not hand out is left out as refused.
 * An address the tenant emailed in the last day gets no email; past the tenant's daily emails nothing is done.
 */
export async function createMembershipsOp(ctx: UserContext, { emails, role, channelId, channelType }: CreateMembershipsInput) {
  const { db, user, organization, tenantId } = ctx.var;

  const { entity, stored } = await requireInviteAllowed(ctx, { channelId, channelType }, role);
  requireTenantInvites(ctx.var.tenant);

  // Held: invites are recorded but emails are held and existing users are not added, all released at publish.
  const held = isHeldInvitation(channelType, entity, role);

  const plan = await planInvites(ctx, { emails, entity, channelType, held });
  const planned = <O extends PlannedAddress['outcome']>(outcome: O) => plan.filter((item): item is Planned<O> => item.outcome === outcome);
  const invites = planned('invite');
  const adds = planned('add');
  // Only an inviter who may hand out the invitation's current role resends it: a new link retires the old one.
  const row = rowToCheck(channelType, entity);
  const mayResend = ({ invitation }: Planned<'resend'>) =>
    checkRoleAssignment(accessFrom(stored), { channel: row, role: invitation.role, action: 'update' });
  const resends = planned('resend').filter(mayResend);
  const refusedEmails = planned('resend')
    .filter((item) => !mayResend(item))
    .map(({ email }) => email);
  const seatTakers = [...invites, ...(channelType === 'organization' ? adds : [])];

  // A held invitation counts toward the tenant's day now: it is emailed once, at its channel's publish.
  const sendNow = held ? [] : [...invites, ...resends].map(({ email }) => email);

  // Outside the transaction: the caps' store waits for a pool connection, which must not happen under the quota lock.
  const taken = await takeInvitationEmails(ctx, { sendNow, sendAtPublish: held ? invites.length : 0 });

  // Seats count under the lock a launch and an import take; a `registerMembershipColumns` resolver's writes commit in this transaction.
  const writing = db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    // Locks `written` and the actor in one statement, in id order: the second lock in `insertMemberships` never waits.
    const written = [...adds, ...planned('member')].map(({ userId }) => userId);
    await requireInviteAllowed({ var: { ...ctx.var, db: tx } }, { channelId, channelType }, role, written);
    const seats = {
      tenantId,
      organizationId: organization.id,
      quota: ctx.var.tenant.restrictions.quotas.user,
      seats: seatTakers.length,
      // A second invitation costs no second seat: an address this request charges is left out of the pending count.
      exceptEmails: seatTakers.map(({ email }) => email),
    };
    if (!(await hasFreeSeats(txCtx, seats))) throw new AppError(403, 'restrict_by_org', 'warn', { entityType: channelType });

    const createdMemberships = await insertMemberships(txCtx, {
      items: adds.map(({ userId }) => ({ userId, role, entity: { ...entity, tenantId }, createdBy: user.id })),
    });
    // A member invited again now holds the membership on purpose: `endBroughtAlongMemberships` no longer ends it.
    await clearBroughtAlong(txCtx, { userIds: planned('member').map(({ userId }) => userId), channelId: entity.id, by: user.id });
    const inserted = await insertInvitations(txCtx, {
      invitations: invites.map(({ email, userId }): typeof invitationsTable.$inferInsert => ({
        id: generateId(),
        email,
        userId,
        role,
        status: held ? 'held' : 'pending',
        createdBy: user.id,
        channelType,
        tenantId,
        ...channelIdColumnsOf(entity),
        channelId: entity.id,
      })),
    });
    const status = held ? 'held' : 'pending';
    await reissueInvitations(txCtx, { invitations: resends.map(({ invitation }) => invitation), role, status, by: user.id });
    return { createdMemberships, inserted };
  });
  // Refused seats or a failed write send no email: what the take reserved goes back.
  const { createdMemberships, inserted } = await writing.catch(async (error: unknown) => {
    await refundInvitationEmails(ctx, taken);
    throw error;
  });
  for (const { userId } of adds) invalidateCache.user(userId);

  if (!held) {
    // New invitations and resends go out alike: a resend names the role its invitation holds now, and its inviter.
    const invitations = [...inserted, ...resends.map(({ invitation }) => invitation)];
    await emailWithinCaps(ctx, { invitations, organization, by: user.id, taken });

    if (adds.length) {
      const channel = { channelType, channelId: entity.id, tenantId, organizationId: organization.id, name: entity.name, role };
      await sendMemberAddedEmails(ctx, { sender: user, channel, organization, added: adds });
    }
  }

  log.info('Users invited on entity level', {
    invited: inserted.length,
    resent: resends.length,
    added: adds.length,
    channelType,
    channelId,
  });

  const outcomes = plan.filter(({ email }) => !refusedEmails.includes(email)).map(toInviteOutcome);
  return { results: createdMemberships.map((membership) => membershipShownTo(membership, user.id)), outcomes, refusedEmails, held };
}

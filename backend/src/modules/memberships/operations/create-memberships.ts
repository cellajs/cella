import type { z } from '@hono/zod-openapi';
import { buildSubject, buildSubjectFromEntity, checkRoleGrant, type EntityRole, hierarchy } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { channelIdColumnsOf, findMenuParent, isHeldInvitation, membershipsBroughtAlong } from '#/modules/memberships/helpers/membership-helpers';
import { membershipAsSeenBy } from '#/modules/memberships/helpers/select';
import type { invitationsTable } from '#/modules/memberships/invitations-db';
import { insertInvitations, raiseInvitations } from '#/modules/memberships/invitations-queries';
import type { membershipCreateBodySchema } from '#/modules/memberships/memberships-schema';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { mailWithinCaps } from '#/modules/memberships/operations/mail-invitations';
import { hasFreeSeats } from '#/modules/memberships/operations/organization-seats';
import { type PlannedAddress, planInvites, toInviteOutcome } from '#/modules/memberships/operations/plan-invites';
import { sendInvitationMails } from '#/modules/memberships/operations/send-invitation-mails';
import { refundInvitationMails, takeInvitationMails } from '#/modules/memberships/operations/take-invitation-mails';
import { assertTenantInvites } from '#/modules/tenants/tenant-restrictions';
import { accessFrom } from '#/permissions/access';
import { assertManagesMember, assertRoleGrant, type ManageMembersContext, withStoredMemberships } from '#/permissions/role-grant';
import type { channelRefSchema } from '#/schemas';
import { log } from '#/utils/logger';

type CreateMembershipsInput = z.infer<typeof membershipCreateBodySchema> & z.infer<typeof channelRefSchema>;

type Planned<O extends PlannedAddress['outcome']> = Extract<PlannedAddress, { outcome: O }>;

/**
 * Refuses an inviter who may not hand out `role` on the channel (`assertManagesMember`), or the roles an accept brings
 * along above it: the accept has no inviter to ask.
 */
const assertInvites = async (ctx: ManageMembersContext, channel: z.infer<typeof channelRefSchema>, role: EntityRole) => {
  const entity = await assertManagesMember(ctx, channel, [role], 'update');
  for (const along of membershipsBroughtAlong(entity, role, findMenuParent(channel.channelType))) {
    const subject = buildSubject(along.channelType, channelIdColumnsOf(entity), { id: along.channelId });
    assertRoleGrant(ctx, { subject, role: along.role, action: 'update' });
  }
  return entity;
};

/**
 * Invites each address as its plan says, for an inviter who may update the channel and read its people: a new invitation, the earlier one sent again (a higher role replaces a lower
 * one), an organization member added at once, or a declined invitation or a member left out. An earlier invitation at a
 * role the inviter may not hand out is left out as rejected.
 * An address the tenant mailed in the last day gets no mail; past the tenant's daily mails nothing is done. Returns
 * what happened to each address.
 */
export async function createMembershipsOp(ctx: UserContext, { emails, role, channelId, channelType }: CreateMembershipsInput) {
  const { db, user, organization, tenantId } = ctx.var;

  const stored = await withStoredMemberships(ctx);
  const entity = await assertInvites(stored, { channelId, channelType }, role);
  assertTenantInvites(ctx.var.tenant);

  // Held: invites are recorded but emails are held and existing users are not added, all released at publish.
  const held = isHeldInvitation(channelType, entity, role);

  const plan = await planInvites(ctx, { emails, entity, channelType, held });
  const planned = <O extends PlannedAddress['outcome']>(outcome: O) => plan.filter((item): item is Planned<O> => item.outcome === outcome);
  const invites = planned('invite');
  const adds = planned('add');
  // An invitation goes out again only from someone who may hand out the role it holds: a new link retires the old one.
  const subject = buildSubjectFromEntity(channelType, entity);
  const mayResend = ({ invitation }: Planned<'resend'>) => checkRoleGrant(accessFrom(stored), { subject, role: invitation.role, action: 'update' });
  const resends = planned('resend').filter(mayResend);
  const rejectedEmails = planned('resend')
    .filter((item) => !mayResend(item))
    .map(({ email }) => email);
  // A higher role replaces a lower one, never the other way. Unheld, a raise releases a held invitation to go out now.
  const raised = resends.filter(({ invitation }) => hierarchy.outranks(channelType, role, invitation.role));
  const raisedIds = new Set(raised.map(({ invitation }) => invitation.id));

  // Seats: new invitations and, at the organization, members added at once. A resend and a member take none.
  const seatTakers = [...invites, ...(channelType === 'organization' ? adds : [])];

  // A held invitation is mailed once at its channel's publish, so it counts toward the tenant's day now.
  const mailedAgain = resends.filter(({ invitation }) => invitation.status === 'pending' || raisedIds.has(invitation.id));
  const mailNow = held ? [] : [...invites, ...mailedAgain].map(({ email }) => email);

  // Outside the transaction: the caps' store waits for a pool connection, which must not happen under the quota lock.
  const taken = await takeInvitationMails(ctx, { mailNow, mailAtPublish: held ? invites.length : 0 });

  // One transaction: the seats are counted under the lock a launch and an import count under, and what a module writes
  // for a membership (`membershipColumns`) commits with it.
  const writing = db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    await assertInvites(await withStoredMemberships({ var: { ...ctx.var, db: tx } }), { channelId, channelType }, role);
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
    await raiseInvitations(txCtx, { invitations: raised.map(({ invitation }) => invitation), role, by: user.id, release: !held });
    return { createdMemberships, inserted };
  });
  // Refused seats or a failed write send no mail: what the take reserved goes back.
  const { createdMemberships, inserted } = await writing.catch(async (error: unknown) => {
    await refundInvitationMails(ctx, taken);
    throw error;
  });
  for (const { userId } of adds) invalidateCache.user(userId);

  if (!held) {
    // New invitations and resends go out alike: a resend names the role its invitation holds now, and its inviter.
    const invitations = [...inserted, ...mailedAgain.map(({ invitation }) => invitation)];
    await mailWithinCaps(ctx, { invitations, organization, by: user.id, taken });

    if (adds.length) {
      const channel = { channelType, channelId: entity.id, tenantId, organizationId: organization.id, name: entity.name, role };
      await sendInvitationMails(ctx, { sender: user, channel, organization, invited: [], added: adds });
    }
  }

  log.info('Users invited on entity level', {
    invited: inserted.length,
    resent: resends.length,
    added: adds.length,
    channelType,
    channelId,
  });

  const outcomes = plan.filter(({ email }) => !rejectedEmails.includes(email)).map(toInviteOutcome);
  return { results: createdMemberships.map((membership) => membershipAsSeenBy(membership, user.id)), outcomes, rejectedEmails, held };
}

import type { z } from '@hono/zod-openapi';
import type { ChannelEntityType, EntityRole } from 'shared';
import type { OrgContext, UserContext } from '#/core/context';
import { findInvitationsByEmails } from '#/modules/memberships/invitations-queries';
import { findInviteeAccounts } from '#/modules/memberships/memberships-queries';
import type { inviteOutcomeSchema, membershipCheckBodySchema } from '#/modules/memberships/memberships-schema';
import type { UserModel } from '#/modules/user/user-db';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { requirePeopleRead } from '#/permissions/visible-people';
import type { channelRefSchema } from '#/schemas';

type InviteOutcome = z.infer<typeof inviteOutcomeSchema>;

type PlanContext = { var: Pick<OrgContext['var'], 'db' | 'organizationId'> & AccessContext['var'] & { user: Pick<UserModel, 'email'> } };
type CheckInvitesInput = z.infer<typeof membershipCheckBodySchema> & z.infer<typeof channelRefSchema>;
type StoredInvitation = Awaited<ReturnType<typeof findInvitationsByEmails>>[number];

/** What an invite does with one address, and the row the invite acts on; only the outcome goes on the wire. */
export type PlannedAddress =
  | { email: string; outcome: 'invite'; userId: string | null }
  | { email: string; outcome: 'add'; userId: string }
  | { email: string; outcome: 'resend'; invitation: StoredInvitation }
  | { email: string; outcome: 'declined'; invitation: StoredInvitation }
  | { email: string; outcome: 'member'; userId: string; role: EntityRole };

interface PlanInvitesInput {
  /** Trimmed and lowercased by the body schema; a repeat is planned once. */
  emails: string[];
  entity: { id: string };
  channelType: ChannelEntityType;
  /** Invitations to this draft wait for its publish: nobody joins it at once. */
  held: boolean;
}

/**
 * What an invite does with each address.
 * The outcome rests only on what the inviter already sees: anyone may invite any address.
 */
export async function planInvites(ctx: PlanContext, { emails, entity, channelType, held }: PlanInvitesInput): Promise<PlannedAddress[]> {
  const { user, isSystemAdmin } = ctx.var;
  const uniqueEmails = [...new Set(emails)];

  const [accounts, invitations] = await Promise.all([
    findInviteeAccounts(ctx, { emails: uniqueEmails, channelType, channelId: entity.id, access: accessFrom(ctx) }),
    findInvitationsByEmails(ctx, { emails: uniqueEmails, channelId: entity.id }),
  ]);
  const accountByEmail = new Map(accounts.map((account) => [account.email, account]));
  const invitationByEmail = new Map(invitations.map((invitation) => [invitation.email, invitation]));

  return uniqueEmails.map((email): PlannedAddress => {
    // An existing invitation is resent; a declined one stays declined until the sweep removes it.
    const invitation = invitationByEmail.get(email);
    if (invitation?.status === 'declined') return { email, outcome: 'declined', invitation };
    if (invitation) return { email, outcome: 'resend', invitation };

    const account = accountByEmail.get(email);
    if (!account) return { email, outcome: 'invite', userId: null };

    const isListedAddress = account.primaryEmail === email;
    if (account.membershipId && account.membershipRole && isListedAddress)
      return { email, outcome: 'member', userId: account.userId, role: account.membershipRole };

    // An organization member the inviter cannot see gets an invitation like an outsider.
    const joinsDirectly = channelType !== 'organization' && !!account.orgMembershipId && account.visible && isListedAddress && !held;
    const isAdminInvitingSelf = user.email === email && isSystemAdmin;
    if (joinsDirectly || isAdminInvitingSelf) return { email, outcome: 'add', userId: account.userId };

    return { email, outcome: 'invite', userId: account.userId };
  });
}

/** The wire form of a planned address: what the inviter may know about it. */
export function toInviteOutcome(planned: PlannedAddress): InviteOutcome {
  if (planned.outcome === 'member') return { email: planned.email, outcome: 'member', role: planned.role };
  if (planned.outcome === 'invite' || planned.outcome === 'add') return { email: planned.email, outcome: planned.outcome };
  const { createdAt, declinedAt } = planned.invitation;
  if (planned.outcome === 'resend') return { email: planned.email, outcome: 'resend', invitedAt: createdAt };
  return { email: planned.email, outcome: 'declined', invitedAt: createdAt, declinedAt: declinedAt ?? undefined };
}

/** What an invite would do with each address; nothing is written or sent. */
export async function checkInvitesOp(ctx: UserContext, { emails, channelId, channelType }: CheckInvitesInput) {
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'update');
  requirePeopleRead(ctx, channelType, entity);

  const plan = await planInvites(ctx, { emails, entity, channelType, held: true });
  return { outcomes: plan.map((item) => toInviteOutcome(item.outcome === 'add' ? { ...item, outcome: 'invite' } : item)) };
}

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

/** What the plan reads of the request: the organization, the inviter's bindings and its address. */
type PlanContext = { var: Pick<OrgContext['var'], 'db' | 'organizationId'> & AccessContext['var'] & { user: Pick<UserModel, 'email'> } };
type CheckInvitesInput = z.infer<typeof membershipCheckBodySchema> & z.infer<typeof channelRefSchema>;
type StoredInvitation = Awaited<ReturnType<typeof findInvitationsByEmails>>[number];

/** One address with what an invite does with it, and the row the invite acts on; only the outcome goes on the wire. */
export type PlannedAddress =
  | { email: string; outcome: 'invite'; userId: string | null }
  | { email: string; outcome: 'add'; userId: string }
  | { email: string; outcome: 'resend'; invitation: StoredInvitation }
  | { email: string; outcome: 'declined'; invitation: StoredInvitation }
  | { email: string; outcome: 'member'; userId: string; role: EntityRole };

interface PlanInvitesInput {
  /** Trimmed and lowercased, as the body schema leaves them; a repeat is planned once. */
  emails: string[];
  entity: { id: string };
  channelType: ChannelEntityType;
  /** Invitations to this draft wait for its publish, so nobody joins it at once. */
  held: boolean;
}

/**
 * What an invite does with each address. Anyone may invite any address, so the answer rests only on what the inviter
 * already sees: the channel's invitations by address, its members by their listed (primary) address, and the
 * organization's members the inviter's roles let it see. An account behind an address picks the email and whether a
 * token is minted, never the answer.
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
    // An invitation goes out again; a declined one stays declined until the sweep removes it.
    const invitation = invitationByEmail.get(email);
    if (invitation?.status === 'declined') return { email, outcome: 'declined', invitation };
    if (invitation) return { email, outcome: 'resend', invitation };

    const account = accountByEmail.get(email);
    if (!account) return { email, outcome: 'invite', userId: null };

    const isListedAddress = account.primaryEmail === email;
    if (account.membershipId && account.membershipRole && isListedAddress)
      return { email, outcome: 'member', userId: account.userId, role: account.membershipRole };

    // An organization member the inviter sees, invited below the organization by their listed address, joins at once,
    // unless the channel is a draft that holds the role: then nobody joins before its publish. An inviter who reads this
    // channel's people but not the directory may not see the member, who then gets an invitation like an outsider.
    const joinsDirectly = channelType !== 'organization' && !!account.orgMembershipId && account.visible && isListedAddress && !held;
    const isAdminInvitingSelf = user.email === email && isSystemAdmin;
    if (joinsDirectly || isAdminInvitingSelf) return { email, outcome: 'add', userId: account.userId };

    return { email, outcome: 'invite', userId: account.userId };
  });
}

/** The wire form of a plan: what the inviter may know about each address. */
export function toInviteOutcome(planned: PlannedAddress): InviteOutcome {
  if (planned.outcome === 'member') return { email: planned.email, outcome: 'member', role: planned.role };
  if (planned.outcome === 'invite' || planned.outcome === 'add') return { email: planned.email, outcome: planned.outcome };
  const { createdAt, declinedAt } = planned.invitation;
  if (planned.outcome === 'resend') return { email: planned.email, outcome: 'resend', invitedAt: createdAt };
  return { email: planned.email, outcome: 'declined', invitedAt: createdAt, declinedAt: declinedAt ?? undefined };
}

/**
 * What an invite would do with each address, for the invite form to show as addresses are added; nothing is written
 * or sent. It needs the same `update` and read of the channel's people an invite does. Every address that is not a member or invited before reads as a
 * new invitation: whether an organization member joins a channel at once depends on the role picked later.
 */
export async function checkInvitesOp(ctx: UserContext, { emails, channelId, channelType }: CheckInvitesInput) {
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'update');
  requirePeopleRead(ctx, channelType, entity);

  const plan = await planInvites(ctx, { emails, entity, channelType, held: true });
  return { outcomes: plan.map((item) => toInviteOutcome(item.outcome === 'add' ? { ...item, outcome: 'invite' } : item)) };
}

// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import type { ChannelEntityType, EntityRole } from 'shared';
import type { OrgContext, UserContext } from '#/core/context';
import { menuParentOf } from '#/modules/memberships/helpers/membership-helpers';
import { findInvitationsByEmails } from '#/modules/memberships/invitations-queries';
import { findInviteeAccounts } from '#/modules/memberships/memberships-queries';
import type { inviteOutcomeSchema, membershipCheckBodySchema } from '#/modules/memberships/memberships-schema';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { requirePeopleRead } from '#/permissions/visible-people';
import type { channelRefSchema } from '#/schemas';

type InviteOutcome = z.infer<typeof inviteOutcomeSchema>;

type PlanContext = { var: Pick<OrgContext['var'], 'db' | 'organizationId'> & AccessContext['var'] };
type CheckInvitesInput = z.infer<typeof membershipCheckBodySchema> & z.infer<typeof channelRefSchema>;
type StoredInvitation = Awaited<ReturnType<typeof findInvitationsByEmails>>[number];

/** What an invite does with one address, and the row the invite acts on; only the outcome goes on the wire. */
export type PlannedAddress =
  | { email: string; outcome: 'invite'; userId: string | null }
  | { email: string; outcome: 'add'; userId: string }
  | { email: string; outcome: 'resend'; invitation: StoredInvitation }
  | { email: string; outcome: 'declined'; invitation: StoredInvitation }
  | { email: string; outcome: 'member'; userId: string; role: EntityRole }
  | { email: string; outcome: 'outside_parent' };

interface PlanInvitesInput {
  /** Trimmed and lowercased by the body schema; a repeat is planned once. */
  emails: string[];
  entity: { id: string } & Record<string, unknown>;
  channelType: ChannelEntityType;
  /** Invitations to this draft wait for its publish: nobody joins it at once. */
  held: boolean;
}

/**
 * What an invite does with each address.
 * The outcome rests only on what the inviter already sees: anyone may invite any address.
 */
export async function planInvites(ctx: PlanContext, { emails, entity, channelType, held }: PlanInvitesInput): Promise<PlannedAddress[]> {
  const uniqueEmails = [...new Set(emails)];
  const parent = menuParentOf({ ...entity, entityType: channelType });

  const [accounts, invitations] = await Promise.all([
    findInviteeAccounts(ctx, { emails: uniqueEmails, channelType, channelId: entity.id, parentId: parent?.channelId, access: accessFrom(ctx) }),
    findInvitationsByEmails(ctx, { emails: uniqueEmails, channelId: entity.id }),
  ]);
  const accountByEmail = new Map(accounts.map((account) => [account.email, account]));
  const invitationByEmail = new Map(invitations.map((invitation) => [invitation.email, invitation]));

  return uniqueEmails.map((email): PlannedAddress => {
    const account = accountByEmail.get(email);
    const isListedAddress = account?.primaryEmail === email;
    // A nested channel takes only people the inviter sees in its menu parent, by their listed address.
    if (parent && !(isListedAddress && account?.inParent)) return { email, outcome: 'outside_parent' };

    // An existing invitation is resent; a declined one stays declined until the sweep removes it.
    const invitation = invitationByEmail.get(email);
    if (invitation?.status === 'declined') return { email, outcome: 'declined', invitation };
    if (invitation) return { email, outcome: 'resend', invitation };

    if (!account) return { email, outcome: 'invite', userId: null };

    if (account.membershipId && account.membershipRole && isListedAddress)
      return { email, outcome: 'member', userId: account.userId, role: account.membershipRole };

    // An organization member the inviter cannot see gets an invitation like an outsider.
    const joinsDirectly = channelType !== 'organization' && !!account.orgMembershipId && account.visible && isListedAddress && !held;
    if (joinsDirectly) return { email, outcome: 'add', userId: account.userId };

    return { email, outcome: 'invite', userId: account.userId };
  });
}

/** The wire form of a planned address: what the inviter may know about it. */
export function toInviteOutcome(planned: PlannedAddress): InviteOutcome {
  if (planned.outcome === 'member') return { email: planned.email, outcome: 'member', role: planned.role };
  if (planned.outcome === 'invite' || planned.outcome === 'add' || planned.outcome === 'outside_parent')
    return { email: planned.email, outcome: planned.outcome };
  const { createdAt, declinedAt } = planned.invitation;
  if (planned.outcome === 'resend') return { email: planned.email, outcome: 'resend', invitedAt: createdAt };
  return { email: planned.email, outcome: 'declined', invitedAt: createdAt, declinedAt: declinedAt ?? undefined };
}

/** What an invite would do with each address; nothing is written or sent. */
export async function checkInvitesOp(ctx: UserContext & OrgContext, { emails, channelId, channelType }: CheckInvitesInput) {
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'update');
  requirePeopleRead(ctx, channelType, entity);

  const plan = await planInvites(ctx, { emails, entity, channelType, held: true });
  return { outcomes: plan.map((item) => toInviteOutcome(item.outcome === 'add' ? { ...item, outcome: 'invite' } : item)) };
}

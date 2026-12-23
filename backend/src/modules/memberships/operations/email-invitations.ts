// review:unreviewed

import type { ChannelEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import type { UserId } from '#/db/utils/ids';
import { issueTokens } from '#/modules/auth/core';
import { resolveEntity } from '#/modules/entities/entities-queries';
import type { InvitationModel } from '#/modules/memberships/invitations-db';
import { lockPendingInvitations, releaseDraftInvitations, stampInvitationsEmailed } from '#/modules/memberships/invitations-queries';
import { sendChannelInviteEmails } from '#/modules/memberships/operations/send-invitation-emails';
import {
  type InvitationEmailsContext,
  nothingTaken,
  refundInvitationEmails,
  type TakenInvitationEmails,
  takeInvitationEmails,
} from '#/modules/memberships/operations/take-invitation-emails';
import { stampWaitlistSubmissionEmailed } from '#/modules/submissions/submissions-queries';
import { findUserById } from '#/modules/user/user-queries';
import type { EntityModel } from '#/tables';
import { log } from '#/utils/logger';

/** One email's invitations; `rawToken` is set only when no account holds the address. */
interface EmailBatch {
  channel: EntityModel<ChannelEntityType>;
  group: (InvitationModel & { rawToken?: string })[];
}

interface EmailInvitationsOpts {
  /** Pending invitations of one organization. */
  ids: string[];
  /** Gives the language for an address without an account, and the name for an email about a channel below it. */
  organization: { defaultLanguageCode: string; name: string };
  /** The manager who sends the emails, stamped as the rows' sender; none for a publish or an invitee's own resend. */
  by?: UserId;
}

/**
 * Emails pending invitations, with a fresh link only for an address no account holds: an account holder decides in-app.
 * Rows are locked while links are issued: an earlier decision leaves its row out, a later decision deletes the link.
 * @returns The invitations emailed; a failed email stamps nothing, and its invitation can be sent again.
 */
async function emailInvitations(ctx: DbContext, { ids, organization, by }: EmailInvitationsOpts) {
  if (!ids.length) return [];

  const batches = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const invitations = await lockPendingInvitations(txCtx, { ids });

    const ready: EmailBatch[] = [];
    for (const group of Map.groupBy(invitations, ({ channelId, role, createdBy }) => `${channelId}:${role}:${createdBy}`).values()) {
      const channel = await resolveEntity(txCtx, {
        entityType: group[0].channelType,
        identifier: group[0].channelId,
        organizationId: group[0].organizationId,
      });
      if (!channel) continue;

      const tokenRequests = group.flatMap(({ id, email, userId, createdBy }) =>
        userId ? [] : [{ kind: 'invitation' as const, email, createdBy, invitationId: id }],
      );
      const links = await issueTokens(txCtx, tokenRequests);
      const linkById = new Map(links.map(({ token, rawToken }) => [token.invitationId, rawToken]));
      ready.push({ channel, group: group.map((invitation) => ({ ...invitation, rawToken: linkById.get(invitation.id) })) });
    }
    return ready;
  });

  const emailed: InvitationModel[] = [];
  for (const { channel, group } of batches) {
    const { createdBy } = group[0];
    const sent = await sendChannelInviteEmails(ctx, {
      sender: await findUserById(ctx, { id: createdBy }),
      channel: { ...group[0], name: channel.name },
      organization,
      invited: group.map(({ email, userId, rawToken }) => ({ email, userId, rawToken })),
    });
    if (!sent) continue;

    await stampInvitationsEmailed(ctx, { ids: group.map(({ id }) => id), by });
    await Promise.all(group.map(({ email }) => stampWaitlistSubmissionEmailed(ctx, { email })));
    emailed.push(...group);
  }

  return emailed;
}

interface EmailWithinCapsOpts extends Omit<EmailInvitationsOpts, 'ids'> {
  /** Pending invitations of one organization. */
  invitations: { id: string; email: string }[];
  /** Emails reserved by a take before the caller's row writes; without it the caps are taken here for every address. */
  taken?: TakenInvitationEmails;
}

/**
 * Emails invitations under the tenant's caps, the one path every membership invitation's email takes.
 * An address emailed in the last day gets nothing; its link keeps working.
 * @returns The invitations whose email went out.
 * @throws AppError 429 `invitation_limit_reached` past the daily emails, when the caps are taken here; nothing is sent.
 */
export async function emailWithinCaps(ctx: DbContext & InvitationEmailsContext, { invitations, taken, ...opts }: EmailWithinCapsOpts) {
  const take = taken ?? (await takeInvitationEmails(ctx, { sendNow: invitations.map(({ email }) => email) }));
  const { emails, emailedInLastDay } = take;

  const toSend = invitations.filter(({ email }) => !emailedInLastDay.has(email));
  const emailed = await emailInvitations(ctx, { ...opts, ids: toSend.map(({ id }) => id) });
  const sentAddresses = new Set(emailed.map(({ email }) => email));
  await refundInvitationEmails(
    ctx,
    take,
    emails.filter((email) => !sentAddresses.has(email)),
  );
  return emailed;
}

interface EmailDraftInvitationsOpts extends Pick<EmailInvitationsOpts, 'organization'> {
  /** A published channel and its descendants. */
  channelIds: string[];
}

/**
 * Emails the channel's draft invitations; their move to pending lets only one publish email them.
 * A failed email waits as pending for a resend; no cap is taken, as each counted toward the tenant's day when made.
 */
export async function emailDraftInvitations(ctx: DbContext & InvitationEmailsContext, { channelIds, organization }: EmailDraftInvitationsOpts) {
  const released = await releaseDraftInvitations(ctx, { channelIds });
  if (!released.length) return [];

  const emailed = await emailWithinCaps(ctx, { invitations: released, organization, taken: nothingTaken() });
  log.info('Draft invitations emailed', { count: emailed.length, released: released.length });
  return emailed;
}

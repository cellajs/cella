import type { ChannelEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import type { UserId } from '#/db/utils/ids';
import { issueTokens } from '#/modules/auth/core';
import { resolveEntity } from '#/modules/entities/entities-queries';
import type { InvitationModel } from '#/modules/memberships/invitations-db';
import { lockPendingInvitations, releaseHeldInvitations, stampInvitationsMailed } from '#/modules/memberships/invitations-queries';
import { sendInvitationMails } from '#/modules/memberships/operations/send-invitation-mails';
import {
  type InvitationMailsContext,
  nothingTaken,
  refundInvitationMails,
  type TakenInvitationMails,
  takeInvitationMails,
} from '#/modules/memberships/operations/take-invitation-mails';
import { stampWaitlistRequestMailed } from '#/modules/requests/requests-queries';
import { findUserById } from '#/modules/user/user-queries';
import type { EntityModel } from '#/tables';
import { log } from '#/utils/logger';

/** One mail's invitations; `rawToken` is set only when no account holds the address. */
type MailBatch = { channel: EntityModel<ChannelEntityType>; group: (InvitationModel & { rawToken?: string })[] };

interface MailInvitationsOpts {
  /** Pending invitations of one organization. */
  ids: string[];
  /** Gives the language for an address without an account, and the name for a mail about a channel below it. */
  organization: { defaultLanguageCode: string; name: string };
  /** The manager who sends the mails, stamped as the rows' sender; none for a publish or an invitee's own resend. */
  by?: UserId;
}

/**
 * Mails pending invitations, with a fresh link only for an address no account holds: an account holder answers in-app.
 * Rows are locked while links are issued: an earlier answer leaves its row out, a later answer deletes the link.
 * @returns The invitations mailed; a failed mail stamps nothing, and its invitation can be sent again.
 */
async function mailInvitations(ctx: DbContext, { ids, organization, by }: MailInvitationsOpts) {
  if (!ids.length) return [];

  const batches = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const invitations = await lockPendingInvitations(txCtx, { ids });

    const ready: MailBatch[] = [];
    for (const group of Map.groupBy(invitations, ({ channelId, role, createdBy }) => `${channelId}:${role}:${createdBy}`).values()) {
      const channel = await resolveEntity(txCtx, { entityType: group[0].channelType, identifier: group[0].channelId, tenantId: group[0].tenantId });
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

  const mailed: InvitationModel[] = [];
  for (const { channel, group } of batches) {
    const { createdBy } = group[0];
    const sent = await sendInvitationMails(ctx, {
      sender: await findUserById(ctx, { id: createdBy }),
      channel: { ...group[0], name: channel.name },
      organization,
      invited: group.map(({ email, userId, rawToken }) => ({ email, userId, rawToken })),
    });
    if (!sent) continue;

    await stampInvitationsMailed(ctx, { ids: group.map(({ id }) => id), by });
    await Promise.all(group.map(({ email }) => stampWaitlistRequestMailed(ctx, { email })));
    mailed.push(...group);
  }

  return mailed;
}

interface MailWithinCapsOpts extends Omit<MailInvitationsOpts, 'ids'> {
  /** Pending invitations of one organization. */
  invitations: { id: string; email: string }[];
  /** Mails reserved by a take before the caller's row writes; without it the caps are taken here for every address. */
  taken?: TakenInvitationMails;
}

/**
 * Mails invitations under the tenant's caps, the one path every membership invitation's mail takes.
 * An address mailed in the last day gets nothing; its link keeps working.
 * @returns The invitations whose mail went out.
 * @throws AppError 429 `invitation_limit_reached` past the daily mails, when the caps are taken here; nothing is sent.
 */
export async function mailWithinCaps(ctx: DbContext & InvitationMailsContext, { invitations, taken, ...opts }: MailWithinCapsOpts) {
  const take = taken ?? (await takeInvitationMails(ctx, { mailNow: invitations.map(({ email }) => email) }));
  const { emails, mailedInLastDay } = take;

  const toMail = invitations.filter(({ email }) => !mailedInLastDay.has(email));
  const mailed = await mailInvitations(ctx, { ...opts, ids: toMail.map(({ id }) => id) });
  const mailedEmails = new Set(mailed.map(({ email }) => email));
  await refundInvitationMails(
    ctx,
    take,
    emails.filter((email) => !mailedEmails.has(email)),
  );
  return mailed;
}

interface MailHeldInvitationsOpts extends Pick<MailInvitationsOpts, 'organization'> {
  /** A published channel and its descendants. */
  channelIds: string[];
}

/**
 * Mails invitations held during the channel's draft; their release to pending lets only one publish mail them.
 * A failed mail waits as pending for a resend; no cap is taken, as each counted toward the tenant's day when made.
 */
export async function mailHeldInvitations(ctx: DbContext & InvitationMailsContext, { channelIds, organization }: MailHeldInvitationsOpts) {
  const released = await releaseHeldInvitations(ctx, { channelIds });
  if (!released.length) return [];

  const mailed = await mailWithinCaps(ctx, { invitations: released, organization, taken: nothingTaken() });
  log.info('Held invitations mailed', { count: mailed.length, released: released.length });
  return mailed;
}

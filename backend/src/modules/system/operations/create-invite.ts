import type { UserContext } from '#/core/context';
import { findSystemInvitationTokens, issueTokens } from '#/modules/auth/core';
import { sendInvitationMails } from '#/modules/memberships/operations/send-invitation-mails';
import { stampWaitlistRequestMailed } from '#/modules/requests/requests-queries';
import { findVerifiedEmails } from '#/modules/system/system-queries';
import { isExpiredDate } from '#/utils/is-expired-date';
import { log } from '#/utils/logger';

/** Invites addresses outside any organization; a verified or still-invited address comes back in `rejectedIds`. */
export async function createInviteOp(ctx: UserContext, emails: string[]) {
  const user = ctx.var.user;
  // The body schema trims and lowercases each address.
  const uniqueEmails = [...new Set(emails)];

  const verifiedEmails = await findVerifiedEmails(ctx, { emails: uniqueEmails });
  const pendingTokens = await findSystemInvitationTokens(ctx, { emails: uniqueEmails });

  // An expired invitation's address is invited again.
  const taken = new Set([
    ...verifiedEmails.map((row) => row.email),
    ...pendingTokens.filter((token) => !isExpiredDate(token.expiresAt)).map((token) => token.email),
  ]);
  const recipientEmails = uniqueEmails.filter((email) => !taken.has(email));
  const rejectedIds = uniqueEmails.filter((email) => taken.has(email));

  if (recipientEmails.length === 0) return { results: [], rejectedIds, invitationCount: 0 };

  // A secret per recipient: no link authenticates another recipient's invitation.
  const issued = await issueTokens(
    ctx,
    recipientEmails.map((email) => ({ kind: 'invitation' as const, email, createdBy: user.id })),
  );

  await Promise.all(issued.map(({ token }) => stampWaitlistRequestMailed(ctx, { email: token.email })));

  // No account holds these addresses and no organization is involved: the mail goes out in the app's language.
  const invited = issued.map(({ token, rawToken }) => ({ email: token.email, rawToken }));
  await sendInvitationMails(ctx, { sender: user, invited });

  log.info('Users invited on system level', { count: issued.length });

  return { results: [], rejectedIds, invitationCount: issued.length };
}

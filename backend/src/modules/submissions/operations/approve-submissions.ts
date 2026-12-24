// review:unreviewed

import { appConfig } from 'shared';
import type { UserContext } from '#/core/context';
import { mailer } from '#/lib/mailer';
import { approveWaitlistSubmissions } from '#/modules/submissions/submissions-queries';
import { log } from '#/utils/logger';
import { waitlistApprovedEmail } from '../../../../emails';

/**
 * Approves waitlist submissions: each address may sign up and create its own organization, and is told by email.
 * A submission of another kind, one approved before, or one whose address an account has proven comes back in `rejectedIds`.
 */
export async function approveSubmissionsOp(ctx: UserContext, ids: string[]) {
  const approved = await approveWaitlistSubmissions(ctx, { ids, approvedBy: ctx.var.user.id });
  const approvedIds = new Set(approved.map(({ id }) => id));
  const rejectedIds = ids.filter((id) => !approvedIds.has(id));

  if (approved.length) {
    // An approval stands without its email: the address can still sign up from the sign-in page.
    const recipients = approved.map(({ email }) => ({ email, lng: appConfig.defaultLanguageCode }));
    await mailer.sendEmails(waitlistApprovedEmail, {}, recipients).catch((err) => log.error('Failed to send waitlist approval emails', { err }));
  }

  log.info('Waitlist submissions approved', { count: approved.length });
  return { results: [], rejectedIds };
}

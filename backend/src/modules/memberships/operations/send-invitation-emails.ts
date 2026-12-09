import { appConfig } from 'shared';
import { buildNotificationLink } from 'shared/notification-link';
import type { DbContext } from '#/core/context';
import { mailer } from '#/lib/mailer';
import { tokenLinkUrl } from '#/modules/auth/core';
import type { InvitationModel } from '#/modules/memberships/invitations-db';
import { findAccountNamesAndLanguages } from '#/modules/memberships/memberships-queries';
import { log } from '#/utils/logger';
import { displayNameFromEmail } from '#/utils/slug';
import { memberAddedEmail, memberInviteEmail, memberInviteWithTokenEmail, systemInviteEmail } from '../../../../emails';

/** An address an invitation email goes to. */
export interface InvitedAddress {
  email: string;
  /** The account holding the address, if any: the email is in that account's language. */
  userId?: string | null;
  /** The token minted for an address without an account: the email carries its link. */
  rawToken?: string;
}

interface InvitationEmailOpts {
  /** The inviter, named in the email; replies reach their address. */
  sender?: { name: string; email?: string };
  /** The invited channel and role; a system invitation names none. */
  channel?: Pick<InvitationModel, 'channelType' | 'channelId' | 'tenantId' | 'organizationId' | 'role'> & { name: string };
  /** `defaultLanguageCode` serves an address without an account; `name` shows in an email about a channel below it. */
  organization?: { defaultLanguageCode: string; name: string } | null;
  /** Addresses that each hold a pending invitation. */
  invited: InvitedAddress[];
  /** Accounts made members at once. */
  added?: InvitedAddress[];
}

/**
 * Sends the invitation emails; an account's email links home, where the account answers its invitation.
 * @returns Whether every email went out; a failed send is logged since the rows are stored, and a failed render throws.
 */
export async function sendInvitationEmails(ctx: DbContext, opts: InvitationEmailOpts): Promise<boolean> {
  const { sender = { name: 'System' }, channel, organization, invited, added = [] } = opts;

  const userIds = [...invited, ...added].flatMap(({ userId }) => (userId ? [userId] : []));
  const accounts = await findAccountNamesAndLanguages(ctx, { userIds });
  const lng = (userId?: string | null) =>
    (userId && accounts.get(userId)?.languageCode) || organization?.defaultLanguageCode || appConfig.defaultLanguageCode;
  // An account removed after the invitation was planned is named from its address.
  const accountHolder = ({ email, userId }: InvitedAddress) => ({
    email,
    lng: lng(userId),
    name: (userId && accounts.get(userId)?.name) || displayNameFromEmail(email),
  });
  const withToken = invited.flatMap(({ email, userId, rawToken }) =>
    rawToken ? [{ email, lng: lng(userId), inviteLink: tokenLinkUrl('invitation', rawToken) }] : [],
  );
  const senderProps = { senderName: sender.name, senderEmail: sender.email };
  let sent = true;
  const logFailure = (err: unknown) => {
    if (!(err instanceof AggregateError)) throw err;
    log.error('Failed to send invitation emails', { err });
    sent = false;
  };

  if (!channel) {
    if (withToken.length) await mailer.sendEmails(systemInviteEmail, senderProps, withToken, sender.email).catch(logFailure);
    return sent;
  }

  const organizationName = channel.channelType === 'organization' ? undefined : organization?.name;
  const statics = { ...senderProps, entityName: channel.name, organizationName, role: channel.role };
  const home = `${appConfig.frontendUrl}${appConfig.defaultRedirectPath}`;
  const page = buildNotificationLink(appConfig.frontendUrl, channel);
  const withoutToken = invited.flatMap((address) => (address.rawToken ? [] : [{ ...accountHolder(address), memberInviteLink: home }]));
  const addedRecipients = added.map((address) => ({ ...accountHolder(address), entityLink: page }));

  if (withToken.length) await mailer.sendEmails(memberInviteWithTokenEmail, statics, withToken, sender.email).catch(logFailure);
  if (withoutToken.length) await mailer.sendEmails(memberInviteEmail, statics, withoutToken, sender.email).catch(logFailure);
  if (addedRecipients.length) await mailer.sendEmails(memberAddedEmail, statics, addedRecipients, sender.email).catch(logFailure);
  return sent;
}

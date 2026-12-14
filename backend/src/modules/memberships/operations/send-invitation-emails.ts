// review:unreviewed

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
import { nameInEmail } from '../../../../emails/shared-texts';
import type { EmailRecipient, EmailTemplateDef } from '../../../../emails/types';

/** An address an invitation email goes to. */
export interface InvitedAddress {
  email: string;
  /** The account holding the address, if any: the email is in that account's language. */
  userId?: string | null;
  /** The token minted for an address without an account: the email carries its link. */
  rawToken?: string;
}

interface Sender {
  name: string;
  email?: string;
}

interface SenderOpts {
  /** The inviter, named in the email; replies reach their address. Without one the email names the system. */
  sender?: Sender;
}

interface ChannelEmailOpts extends SenderOpts {
  /** The channel and the role it gives. */
  channel: Pick<InvitationModel, 'channelType' | 'channelId' | 'tenantId' | 'organizationId' | 'role'> & { name: string };
  /** `defaultLanguageCode` serves an address without an account; `name` shows in an email about a channel below it. */
  organization: { defaultLanguageCode: string; name: string };
}

/** Reads the accounts holding the addresses: an email goes out in its account's language, else in `defaultLanguageCode`. */
const readRecipients = async (ctx: DbContext, addresses: InvitedAddress[], defaultLanguageCode: string) => {
  const userIds = addresses.flatMap(({ userId }) => (userId ? [userId] : []));
  const accounts = await findAccountNamesAndLanguages(ctx, { userIds });
  const lng = (userId?: string | null) => (userId && accounts.get(userId)?.languageCode) || defaultLanguageCode;
  return {
    withToken: addresses.flatMap(({ email, userId, rawToken }) =>
      rawToken ? [{ email, lng: lng(userId), inviteLink: tokenLinkUrl('invitation', rawToken) }] : [],
    ),
    // An account removed after the invitation was planned is named from its address.
    accountHolder: ({ email, userId }: InvitedAddress) => ({
      email,
      lng: lng(userId),
      name: (userId && accounts.get(userId)?.name) || displayNameFromEmail(email),
    }),
  };
};

/** Sends one template; a failed send is logged since the rows are stored, and a failed render throws. */
const sendLogged = async <TStatic, TRecipient extends EmailRecipient>(
  template: EmailTemplateDef<TStatic, TRecipient>,
  statics: TStatic,
  recipients: TRecipient[],
  sender?: Sender,
): Promise<boolean> => {
  if (!recipients.length) return true;
  try {
    await mailer.sendEmails(template, statics, recipients, sender?.email);
    return true;
  } catch (err) {
    if (!(err instanceof AggregateError)) throw err;
    log.error('Failed to send invitation emails', { err });
    return false;
  }
};

const senderStatics = (sender?: Sender) => ({ senderName: nameInEmail(sender?.name ?? 'System'), senderEmail: sender?.email });

const channelStatics = ({ sender, channel, organization }: ChannelEmailOpts) => ({
  ...senderStatics(sender),
  entityName: nameInEmail(channel.name),
  organizationName: channel.channelType === 'organization' ? undefined : nameInEmail(organization.name),
  role: channel.role,
});

/** Emails each address its system invitation link; answers whether every email went out. */
export async function sendSystemInviteEmails(ctx: DbContext, { sender, invited }: SenderOpts & { invited: InvitedAddress[] }) {
  const { withToken } = await readRecipients(ctx, invited, appConfig.defaultLanguageCode);
  return sendLogged(systemInviteEmail, senderStatics(sender), withToken, sender);
}

/**
 * Emails each address its invitation to a channel; answers whether every email went out.
 * An address without an account gets a link, an account's email links home, where the account answers its invitation.
 */
export async function sendChannelInviteEmails(ctx: DbContext, opts: ChannelEmailOpts & { invited: InvitedAddress[] }) {
  const { sender, organization, invited } = opts;
  const { withToken, accountHolder } = await readRecipients(ctx, invited, organization.defaultLanguageCode);
  const memberInviteLink = `${appConfig.frontendUrl}${appConfig.defaultRedirectPath}`;
  const withoutToken = invited.flatMap((address) => (address.rawToken ? [] : [{ ...accountHolder(address), memberInviteLink }]));
  const statics = channelStatics(opts);
  const linksSent = await sendLogged(memberInviteWithTokenEmail, statics, withToken, sender);
  const homesSent = await sendLogged(memberInviteEmail, statics, withoutToken, sender);
  return linksSent && homesSent;
}

/** Emails each account it was made a member of a channel, with a link to the channel's page; answers whether every email went out. */
export async function sendMemberAddedEmails(ctx: DbContext, opts: ChannelEmailOpts & { added: InvitedAddress[] }) {
  const { sender, channel, organization, added } = opts;
  const { accountHolder } = await readRecipients(ctx, added, organization.defaultLanguageCode);
  const entityLink = buildNotificationLink(appConfig.frontendUrl, channel);
  const recipients = added.map((address) => ({ ...accountHolder(address), entityLink }));
  return sendLogged(memberAddedEmail, channelStatics(opts), recipients, sender);
}

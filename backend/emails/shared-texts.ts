import { appConfig } from 'shared';
import { type LinkTokenKind, tokenPolicies } from '#/modules/auth/core';
import { TimeSpan } from '#/utils/time-span';
import { i18n, plainText } from './i18n';

const unitNames: Record<TimeSpan['unit'], string> = { ms: 'millisecond', s: 'second', m: 'minute', h: 'hour', d: 'day', w: 'week' };

const spanText = (lng: string, { value, unit }: TimeSpan) =>
  new Intl.NumberFormat(lng, { style: 'unit', unit: unitNames[unit], unitDisplay: 'long' }).format(value);

/** A number of seconds in words in `lng`, in the longest unit that holds it whole: "30 minutes", "3 weeks". */
export const durationText = (lng: string, seconds: number) => {
  const spans = (['w', 'd', 'h', 'm'] as const).map((unit) => new TimeSpan(seconds / new TimeSpan(1, unit).seconds(), unit));
  return spanText(lng, spans.find(({ value }) => Number.isInteger(value)) ?? new TimeSpan(seconds, 's'));
};

/** "This link expires in 15 minutes.", from the link kind's token policy: the email and the token cannot disagree. */
export const linkExpiresText = (lng: string, kind: LinkTokenKind) =>
  i18n.t('backend:email.link_expires', { lng, duration: spanText(lng, tokenPolicies[kind].ttl), ...plainText });

/** Preview of an invitation to an address without an account: how to sign in and how long the link works. */
export const invitePreviewText = (lng: string) =>
  i18n.t('backend:email.invite_preview', { lng, duration: spanText(lng, tokenPolicies.invitation.ttl), ...plainText });

/** Key suffix naming the organization beside a channel; an email about an organization passes no `organizationName`. */
export const organizationScope = (organizationName?: string) => (organizationName ? '_in_organization' : '');

/** Translated HTML telling a reader what to do when the email was not their doing. */
export const endingFor = (lng: string, kind: 'ignore' | 'no_change' | 'secure' | 'reply') =>
  i18n.t(`backend:email.ending.${kind}`, { lng, accountUrl: `${appConfig.frontendUrl}/account` });

/** The ending of an email another person caused. */
export const senderEndingFor = (lng: string, { senderName, senderEmail, ignorable }: SenderEnding) =>
  [
    ignorable && i18n.t('backend:email.ending.invitation', { lng }),
    senderEmail && i18n.t('backend:email.ending.reply_to_sender', { lng, senderName }),
  ]
    .filter(Boolean)
    .join(' ');

interface SenderEnding {
  senderName: string;
  /** The address replies go to; without one the reply clause is left out. */
  senderEmail?: string;
  /** True when nothing happens until the reader acts, as with an invitation. */
  ignorable: boolean;
}

/** The sender in translated HTML, with their address when known: anyone can type the same display name. */
export const senderHtml = (lng: string, name: string, email?: string) =>
  email ? i18n.t('backend:email.sender_with_address', { lng, name, email }) : i18n.t('backend:email.sender', { lng, name });

// review:reviewed by:flipvanhaaren (2026-12-13, b134803f)

import { appConfig, type EntityRole } from 'shared';
import { type LinkTokenKind, tokenPolicies } from '#/modules/auth/core';
import { TimeSpan } from '#/utils/time-span';
import { emailI18n, plainText } from './email-i18n';

/** What a membership email says of its channel and its sender, the same for every recipient. */
export interface ChannelEmailStatic {
  senderName: string;
  /** The sender's address, which replies reach; shown beside the name. */
  senderEmail?: string;
  entityName: string;
  organizationName?: string;
  role: EntityRole;
}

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
  emailI18n.t('backend:email.link_expires', { lng, duration: spanText(lng, tokenPolicies[kind].ttl), ...plainText });

/** Preview of an invitation to an address without an account: how to sign in and how long the link works. */
export const invitePreviewText = (lng: string) =>
  emailI18n.t('backend:email.invite_preview', { lng, duration: spanText(lng, tokenPolicies.invitation.ttl), ...plainText });

/** Key suffix for text that states the organization beside a channel; an email about an organization passes no `organizationName`. */
export const organizationScope = (organizationName?: string) => (organizationName ? '_in_organization' : '');

/** Translated HTML telling a reader what to do when the email was not their doing. */
export const endingFor = (lng: string, kind: 'ignore' | 'invitation' | 'no_change' | 'secure' | 'reply') =>
  emailI18n.t(`backend:email.ending.${kind}`, { lng, accountUrl: `${appConfig.frontendUrl}/account` });

const maxNameLength = 60;

/**
 * A name a person typed, for an email to someone who may not know them: it reads the same and is cut at 60 characters.
 * Mail apps link `evil.com` in plain text; the joiners around each dot, colon and slash keep the name text.
 */
export const nameInEmail = (name: string) => {
  const characters = [...name];
  const short = characters.length > maxNameLength ? `${characters.slice(0, maxNameLength - 1).join('')}…` : name;
  return short.replace(/[.:/]/g, '\u200D$&\u200D');
};

/** The clause that replies reach the person who caused the email; empty without their address. */
export const replyToSenderText = (lng: string, { senderName, senderEmail }: { senderName: string; senderEmail?: string }) =>
  senderEmail ? emailI18n.t('backend:email.ending.reply_to_sender', { lng, senderName }) : '';

/** The sender in translated HTML, with their address when known: anyone can type the same display name. */
export const senderHtml = (lng: string, name: string, email?: string) =>
  email ? emailI18n.t('backend:email.sender_with_address', { lng, name, email }) : emailI18n.t('backend:email.sender', { lng, name });

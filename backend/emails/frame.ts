// review:reviewed by:flipvanhaaren (2026-12-13, 42b7bec0)

import { appConfig } from 'shared';
import { regionName } from '#/lib/geoip';
import type { RequestDetails } from '#/lib/request-details';
import { emailI18n, plainText } from './email-i18n';
import { type EmailTemplateDef, type ParamPlaceholder, plainParam } from './types';

/** One row of the request details: a label and its value, both plain text. */
export interface RequestDetailRow {
  label: string;
  value: string;
}

/** What the mailer adds around every template's content. */
export interface EmailFrame {
  /** The language the email is written in, for the root element. */
  lang: string;
  /** Rows at the end of the body panel; set only for a template that declares them and a send inside a request. */
  requestDetails?: RequestDetailRow[];
  /** "Sent to <address> by <app>"; the mailer fills the address placeholder per recipient. */
  sentTo?: string;
  /** The company's postal address on one line, country in the email's language; unset when the config has none. */
  postalAddress?: string;
  /** The label of the footer's link to the support address. */
  supportText: string;
}

const emailTimeFormat = (lng: string) =>
  new Intl.DateTimeFormat(lng, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
    timeZoneName: 'short',
  });

/** Formats `iso` for `lng` in UTC, since no user row stores a timezone; returns a non-date `iso` unchanged. */
export function formatEmailTime(iso: string, lng: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : emailTimeFormat(lng).format(date);
}

/** A request's source details on one line, without the time a room stamps; undefined outside a request or when unknown. */
export function sourceDetailsLine(lng: string, details: RequestDetails | null) {
  if (!details) return undefined;
  const rows = requestDetailRows(lng, details).slice(0, -1);
  return rows.map((row) => row.value).join(', ') || undefined;
}

/** Rows in `lng`, a row with an unknown value left out; the time row is always there and comes last. */
function requestDetailRows(lng: string, { at, regionCode, browser, os }: RequestDetails): RequestDetailRow[] {
  const rows: RequestDetailRow[] = [];
  if (regionCode) {
    rows.push({
      label: emailI18n.t('c:country', { lng, ...plainText }),
      value: emailI18n.t('backend:email.request_details.country_value', { lng, country: regionName(regionCode, lng), ...plainText }),
    });
  }
  const device = browser && os ? emailI18n.t('backend:email.request_details.browser_value', { lng, browser, os, ...plainText }) : (browser ?? os);
  if (device) rows.push({ label: emailI18n.t('c:browser', { lng, ...plainText }), value: device });
  rows.push({ label: emailI18n.t('c:time', { lng, ...plainText }), value: formatEmailTime(at, lng) });
  return rows;
}

/**
 * The frame of one send in `lng`; request details need the template's declaration and a request.
 * An email about what another person did never shows that person's source details.
 */
export function emailFrame<TStatic>(
  template: Pick<EmailTemplateDef<TStatic>, 'requestDetails'>,
  statics: TStatic,
  lng: string,
  details: RequestDetails | null,
  param: ParamPlaceholder = plainParam,
): EmailFrame {
  const declared = typeof template.requestDetails === 'function' ? template.requestDetails(statics) : template.requestDetails === true;
  return {
    lang: lng,
    requestDetails: details && declared ? requestDetailRows(lng, details) : undefined,
    sentTo: emailI18n.t('backend:email.sent_to', { lng, email: param('email'), ...plainText }),
    postalAddress: postalAddress(lng),
    supportText: emailI18n.t('backend:email.support_email', { lng }),
  };
}

function postalAddress(lng: string) {
  const { address } = appConfig.company;
  if (!address) return undefined;
  return `${address.streetAddress}・${address.city}・${regionName(address.regionCode, lng)}, ${address.postalCode}`;
}

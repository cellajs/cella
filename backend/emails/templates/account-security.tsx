// review:reviewed by:flipvanhaaren (2026-12-13, 5ea944cb)

import { EmailGreeting, EmailLayout, EmailParagraph } from '../components';
import { emailI18n, plainText } from '../email-i18n';
import { formatEmailTime } from '../frame';
import { durationText, endingFor } from '../shared-texts';
import { defineEmailTemplate } from '../types';

export type AccountSecurityType =
  | 'mfa-enabled'
  | 'mfa-disabled'
  | 'totp-lockout'
  | 'sysadmin-fail'
  | 'sysadmin-signin'
  | 'passkey-added'
  | 'passkey-deleted'
  | 'totp-added'
  | 'totp-deleted'
  | 'identity-added'
  | 'identity-removed'
  | 'email-removed'
  | 'admin-sessions-revoked'
  | 'admin-passkeys-removed'
  | 'admin-totp-removed'
  | 'admin-identities-removed'
  | 'tenant-created'
  | 'system-role-granted'
  | 'system-role-changed'
  | 'system-role-revoked'
  | 'new-sign-in';

/** Types the security inbox gets: operator email, with no greeting and no advice for an account holder. */
const inboxTypes: AccountSecurityType[] = [
  'sysadmin-fail',
  'sysadmin-signin',
  'tenant-created',
  'system-role-granted',
  'system-role-changed',
  'system-role-revoked',
];

interface AccountSecurityStatic {
  name: string;
  type: AccountSecurityType;
  /** Values the type's text states; `timestamp` (ISO) and `duration` (seconds) show in the reader's language. */
  details?: Record<string, string | number>;
}

export const accountSecurityEmail = defineEmailTemplate<AccountSecurityStatic>()({
  name: 'account-security',
  translate(lng, { name, type, details = {} }) {
    const baseProps = { lng };
    const values = {
      ...details,
      ...(typeof details.timestamp === 'string' && { timestamp: formatEmailTime(details.timestamp, lng) }),
      ...(typeof details.duration === 'number' && { duration: durationText(lng, details.duration) }),
    };
    const forAccountHolder = !inboxTypes.includes(type);
    const title = emailI18n.t(`backend:email.account_security.${type}.title`, { ...baseProps, ...values, ...plainText });
    return {
      subject: emailI18n.t('backend:email.account_security.subject', { ...baseProps, title, ...plainText }),
      previewText: emailI18n.t('backend:email.account_security.preview', { ...baseProps, name, ...plainText }),
      // Details stay escaped: they can carry request-derived text, and the header and body render as HTML.
      headerHtml: emailI18n.t(`backend:email.account_security.${type}.title`, { ...baseProps, ...values }),
      hiText: forAccountHolder && name ? emailI18n.t('backend:email.hi', { lng, name, ...plainText }) : '',
      bodyHtml: emailI18n.t(`backend:email.account_security.${type}.text`, { ...baseProps, ...values }),
      endingHtml: forAccountHolder ? endingFor(lng, 'secure') : undefined,
    };
  },
  component({ previewText, headerHtml, hiText, bodyHtml, endingHtml, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} headerHtml={headerHtml} endingHtml={endingHtml}>
        {hiText && <EmailGreeting>{hiText}</EmailGreeting>}
        <EmailParagraph html={bodyHtml} />
      </EmailLayout>
    );
  },
  requestDetails: true,
  preview: {
    statics: {
      name: 'Emily',
      type: 'new-sign-in',
      details: { authMethod: 'Passkey' },
    },
    recipient: {},
  },
});

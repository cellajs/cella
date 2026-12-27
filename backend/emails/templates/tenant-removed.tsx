// review:reviewed by:flipvanhaaren (2026-12-13, af2fa025)

import type { DeliveryNoteStatic } from '../chat-text';
import { EmailLayout, EmailText } from '../components';
import { emailI18n, plainText } from '../email-i18n';
import { formatEmailTime } from '../frame';
import { defineEmailTemplate } from '../types';

interface TenantRemovedStatic extends DeliveryNoteStatic {
  organizationId: string;
  /** Null for a tenant that held no organization. */
  organizationName: string | null;
  /** ISO moments of the deletion (a demo's expiry) and of the removal. */
  deletedAt: string;
  removedAt: string;
  /** What the removal deleted, one line per kind, e.g. `attachment: 12`. */
  counts: string[];
}

const recordLines = (lng: string, { organizationId, deletedAt, removedAt, counts }: TenantRemovedStatic) => [
  `Tenant: ${organizationId}`,
  `Deleted: ${formatEmailTime(deletedAt, lng)}`,
  `Removed: ${formatEmailTime(removedAt, lng)}, with its organization and the stored files it held. Backups expire on their own schedule.`,
  ...counts,
];

/** A tenant is named by its organization; one that held none, by its id. */
const tenantLabel = ({ organizationId, organizationName }: TenantRemovedStatic) => organizationName ?? organizationId;

/** Tells the operator a tenant was removed after its deleted-tenant period: the written record of a destruction. */
export const tenantRemovedEmail = defineEmailTemplate<TenantRemovedStatic>()({
  name: 'tenant-removed',
  translate(lng, statics) {
    const subject = emailI18n.t('backend:email.tenant_removed.title', { name: tenantLabel(statics), lng, ...plainText });
    return {
      subject,
      previewText: subject,
      headerHtml: emailI18n.t('backend:email.tenant_removed.title', { name: tenantLabel(statics), lng }),
      lines: recordLines(lng, statics),
      endingHtml: statics.deliveryNote,
    };
  },
  component({ previewText, headerHtml, lines, endingHtml, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} headerHtml={headerHtml} endingHtml={endingHtml}>
        {lines.map((line) => (
          <EmailText key={line}>{line}</EmailText>
        ))}
      </EmailLayout>
    );
  },
  chat(lng, statics) {
    return {
      headlineHtml: emailI18n.t('backend:chat.tenant_removed', { name: tenantLabel(statics), lng }),
      quote: recordLines(lng, statics).join('\n'),
    };
  },
  preview: {
    statics: {
      organizationId: '01980f3a-6b2c-7d4e-8f10-2a3b4c5d6e7f',
      organizationName: 'Example School',
      deletedAt: '2026-06-01T10:00:00.000Z',
      removedAt: '2026-09-29T03:00:00.000Z',
      counts: ['members: 42', 'attachment: 310'],
    },
    recipient: {},
  },
});

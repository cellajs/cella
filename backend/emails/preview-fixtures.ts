// review:flipvanhaaren status:reviewed (2026-12-13, 0d94ef2c)

import { getEmailTemplates } from '#/lib/module';
import type { RequestDetails } from '#/lib/request-details';
import type { AnyEmailTemplateDef } from './types';

/** The address a preview names in its footer. */
export const previewRecipientEmail = 'emily@example.com';

/** The request a preview pretends to run in, so templates that declare request details show them. */
export const previewRequestDetails: RequestDetails = {
  requestId: 'd97be30c-c253-470d-948f-f2983733c77f',
  at: '2026-10-27T09:30:00.000Z',
  regionCode: 'NL',
  browser: 'Firefox',
  os: 'macOS',
};

/** One preview to render: a template's default sample data, or one of its `previewVariants`. */
export interface EmailPreview {
  template: AnyEmailTemplateDef;
  /** Absent for the default `preview`. */
  variant?: string;
  data: AnyEmailTemplateDef['preview'];
}

/** Every preview of the templates modules declare: each template's default, then each of its variants. */
export const emailPreviewList = (): EmailPreview[] =>
  [...getEmailTemplates().values()].flatMap((template) => [
    { template, data: template.preview },
    ...Object.entries(template.previewVariants ?? {}).map(([variant, data]) => ({ template, variant, data })),
  ]);

/** A preview as the index and `/list` name it: `<name>`, or `<name>?variant=<variant>`. */
export const previewPath = ({ template, variant }: Pick<EmailPreview, 'template' | 'variant'>) =>
  variant ? `${template.name}?variant=${variant}` : template.name;

/** A template's default sample data, or the named variant's; undefined for an undeclared variant. */
export const previewData = (template: AnyEmailTemplateDef, variant?: string) =>
  variant === undefined ? template.preview : template.previewVariants?.[variant];

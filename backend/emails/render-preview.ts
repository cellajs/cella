// review:flipvanhaaren status:reviewed (2026-12-13, 2cd6a09b)

import { getEmailTemplates } from '#/lib/module';
import { emailFrame } from './frame';
import { previewData, previewRecipientEmail, previewRequestDetails } from './preview-fixtures';
import { render } from './renderer/render';
import { brevoPlaceholder } from './types';

export interface RenderEmailPreviewOptions {
  lng: string;
  /** One of the template's `previewVariants`; its default `preview` when absent. */
  variant?: string;
  /** Renders per-recipient props as the Brevo placeholders the mailer sends. */
  placeholders?: boolean;
}

/**
 * Uses the real render pipeline, so preview output matches what the mailer sends.
 * @throws Error for a template no module declares, or a variant the template does not declare.
 */
export async function renderEmailPreview(name: string, { lng, variant, placeholders = false }: RenderEmailPreviewOptions) {
  const def = getEmailTemplates().get(name);
  if (!def) throw new Error(`Unknown email preview: ${name}`);
  const data = previewData(def, variant);
  if (!data) throw new Error(`Unknown preview variant of ${name}: ${variant}`);

  const htmlParams = { ...def.htmlParams };
  // A per-recipient value: the placeholder the mailer leaves, or the value Brevo would fill in.
  const param = (key: string) => {
    if (placeholders) return brevoPlaceholder(key, htmlParams);
    return key === 'email' ? previewRecipientEmail : (data.recipient[key] ?? brevoPlaceholder(key, htmlParams));
  };
  const { subject, ...componentProps } = def.translate(lng, data.statics, (key) => param(String(key)));

  const recipientProps = placeholders
    ? Object.fromEntries(Object.keys(data.recipient).map((key) => [key, brevoPlaceholder(key, htmlParams)]))
    : data.recipient;

  const frame = emailFrame(def, data.statics, lng, previewRequestDetails, param);
  const html = await render(def.component({ ...componentProps, ...recipientProps, frame }));
  return { subject, html };
}

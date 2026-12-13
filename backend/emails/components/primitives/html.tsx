// review:flipvanhaaren status:reviewed (2026-12-13, 0e283980)

import type { BaseProps, JsxEmailComponent } from '../../renderer/types.js';

export interface HtmlProps extends BaseProps<'html'> {
  /** The email's language, e.g. `nl`. */
  lang: string;
}

const vmlNamespaces = { 'xmlns:o': 'urn:schemas-microsoft-com:office:office', 'xmlns:v': 'urn:schemas-microsoft-com:vml' };

export const Html: JsxEmailComponent<HtmlProps> = ({ children, lang, dir = 'ltr', ...props }) => (
  <html {...props} lang={lang} dir={dir} {...vmlNamespaces}>
    {children}
  </html>
);

Html.displayName = 'Html';

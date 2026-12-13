// review:flipvanhaaren status:reviewed (2026-12-13, e88a7e61)

import sanitizeHtml, { type IOptions } from 'sanitize-html';

const inlinePolicy: IOptions = {
  allowedTags: ['strong', 'em', 'b', 'i', 'u', 'br', 'span', 'a'],
  allowedAttributes: { a: ['href', 'rel', 'target'], span: ['style'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  transformTags: { a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }) },
};

/** Long-form rich text: a wider tag set; URL schemes stay restricted, but `data` is allowed on links and images. */
const richTextPolicy: IOptions = {
  allowedTags: [
    'p',
    'br',
    'strong',
    'em',
    'b',
    'i',
    'u',
    's',
    'a',
    'ul',
    'ol',
    'li',
    'blockquote',
    'code',
    'pre',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'span',
    'div',
    'img',
    'hr',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
  ],
  allowedAttributes: {
    a: ['href', 'rel', 'target'],
    img: ['src', 'alt', 'width', 'height'],
    span: ['style', 'class'],
    div: ['style', 'class'],
    p: ['style', 'class'],
    table: ['class'],
    th: ['colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'data'],
  transformTags: { a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }) },
};

const policies = { inline: inlinePolicy, richText: richTextPolicy } as const;

export type SafeHtmlPolicy = keyof typeof policies;

/** Reduces untrusted HTML to the policy's allowlist. */
export const sanitizeEmailHtml = (html: string, policy: SafeHtmlPolicy) => sanitizeHtml(html, policies[policy]);

interface SafeHtmlProps {
  /** Untrusted HTML. */
  html: string;
  /** `inline` for translated snippets, `richText` for newsletter content. */
  policy: SafeHtmlPolicy;
  as?: 'span' | 'div';
  className?: string;
}

/** Sanitizes `html` by `policy` and renders it; `Raw`, `EmailButton` and `Container` also set `dangerouslySetInnerHTML`. */
export const SafeHtml = ({ html, policy, as: Tag = 'span', className }: SafeHtmlProps) => {
  const clean = sanitizeEmailHtml(html, policy);
  // biome-ignore lint/security/noDangerouslySetInnerHtml: input is sanitized via sanitize-html allowlist policy
  return <Tag className={className} dangerouslySetInnerHTML={{ __html: clean }} />;
};

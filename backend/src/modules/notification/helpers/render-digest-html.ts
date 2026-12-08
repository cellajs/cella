import { i18n } from '../../../../emails/i18n';
import { escapeString } from '../../../../emails/renderer/escape-string';

/** One channel's part of a digest; `overflow` counts the rows past `lines`, shown as "and N more". */
export interface DigestSection {
  channelId: string;
  channelName: string;
  lines: string[];
  overflow: number;
}

// A tag holds no `<`: the match stays linear on a run of `<`, and the body can be a whole description.
const tag = /<[^<>]*>/g;
const namedEntities: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

function htmlToPlainText(html: string): string {
  return html
    .replace(tag, ' ')
    .replace(/&[a-z#0-9]+;/gi, (entity) => namedEntities[entity.toLowerCase()] ?? ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Plain text truncated on a word boundary, unescaped: Brevo escapes the param it fills. */
export function htmlToExcerpt(html: string, maxLength: number): string {
  const text = htmlToPlainText(html);
  if (text.length <= maxLength) return text;

  const cut = text.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > maxLength * 0.6 ? lastSpace : maxLength)}…`;
}

/**
 * One digest line as HTML from `c:email.digest_line.<kind>`, which an app extends in `common.app.json`.
 * @param contextTitle - Title of the item the notification is about; empty renders as `-`.
 * @returns The line, safe to place in the digest's HTML list.
 */
export function describeDigestRow(kind: string, contextTitle: string, lng: string): string {
  // `defaultValue` opens the types to a key built from the kind; the generic line always resolves before it.
  return i18n.t([`c:email.digest_line.${kind}`, 'c:email.digest_line.default'], { lng, title: contextTitle || '-', defaultValue: '' });
}

/**
 * Digest sections as HTML, the digest mail's declared HTML param.
 * Only the channel names are escaped here: each line goes in as given and must come from `describeDigestRow`.
 */
export function renderSectionsHtml(sections: DigestSection[], lng: string): string {
  return sections
    .map((section) => {
      const items = section.lines.map((line) => `<li>${line}</li>`).join('');
      const more = section.overflow > 0 ? `<li>${i18n.t('c:email.digest_overflow', { lng, count: section.overflow })}</li>` : '';
      return `<h3>${escapeString(section.channelName)}</h3><ul>${items}${more}</ul>`;
    })
    .join('');
}

// review:unreviewed

import { Parser } from 'htmlparser2';
import { linkCardTextMax, plainLinkText } from 'shared/documents/validate-block-media-urls';
import type { LinkCardType } from '#/modules/link-cards/link-cards-schema';

/** A page's head as a card shows it: plain text within its caps, absolute URLs. */
export interface PageHead {
  title: string;
  description: string;
  /** `og:site_name`; empty when the page names none. */
  siteName: string;
  type: LinkCardType;
  image: string | null;
  icon: string | null;
  /** The page of a video player the page declares (`og:video` of type `text/html`, else `twitter:player`). */
  player: string | null;
}

/** A page may declare icons of a few hundred pixels; a card shows one far smaller. */
const iconMaxPixels = 512;

const charsetIn = (text: string) => /charset=["']?([\w-]+)/i.exec(text)?.[1];

const decodePage = (bytes: Buffer, contentType: string): string => {
  const label = charsetIn(contentType) ?? charsetIn(bytes.toString('latin1', 0, 2048)) ?? 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
};

const iconSize = ({ rel = '', sizes = '' }: Record<string, string>): number | null => {
  const rels = rel.toLowerCase().split(/\s+/);
  const touch = rels.some((token) => token.startsWith('apple-touch-icon'));
  if (!touch && !rels.includes('icon')) return null;
  const declared = Math.max(0, ...[...sizes.matchAll(/(\d+)x\d+/gi)].map(([, side]) => Number(side)));
  return declared || (touch ? 180 : 0);
};

const cardTypeOf = (ogType: string): LinkCardType => {
  if (ogType === 'article') return 'article';
  return ogType.startsWith('video') ? 'video' : 'link';
};

/**
 * Reads a card from a page's head, OpenGraph first, then Twitter Cards; parsing stops at `</head>` or `<body>`.
 * @param pageUrl The URL that answered, which relative URLs resolve against.
 */
export const extractHead = (bytes: Buffer, contentType: string, pageUrl: string): PageHead => {
  const meta = new Map<string, string>();
  const icons: { href: string; size: number }[] = [];
  let title = '';
  let inTitle = false;

  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === 'body') parser.pause();
      if (name === 'title' && !title) inTitle = true;
      const key = (attributes.property ?? attributes.name)?.toLowerCase();
      if (name === 'meta' && key && attributes.content && !meta.has(key)) meta.set(key, attributes.content);
      const size = name === 'link' && attributes.href ? iconSize(attributes) : null;
      if (size !== null && size <= iconMaxPixels) icons.push({ href: attributes.href, size });
    },
    ontext(text) {
      if (inTitle) title += text;
    },
    onclosetag(name) {
      if (name === 'title') inTitle = false;
      if (name === 'head') parser.pause();
    },
  });
  parser.end(decodePage(bytes, contentType));

  const first = (...keys: string[]) => keys.map((key) => meta.get(key)?.trim()).find(Boolean) ?? '';
  const absolute = (href: string) => (href && URL.canParse(href, pageUrl) ? new URL(href, pageUrl).href : null);
  const icon = icons.sort((a, b) => b.size - a.size)[0];
  const ogPlayer = first('og:video:type') === 'text/html' ? first('og:video:secure_url', 'og:video:url', 'og:video') : '';

  return {
    title: plainLinkText(first('og:title', 'twitter:title') || title, linkCardTextMax.title),
    description: plainLinkText(first('og:description', 'twitter:description', 'description'), linkCardTextMax.description),
    siteName: plainLinkText(first('og:site_name'), linkCardTextMax.publisher),
    type: cardTypeOf(first('og:type')),
    image: absolute(first('og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src')),
    icon: icon ? absolute(icon.href) : null,
    player: absolute(ogPlayer || first('twitter:player')),
  };
};

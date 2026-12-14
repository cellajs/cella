// review:reviewed by:flipvanhaaren (2026-12-14, 363e6275)

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { appConfig } from '../../shared/index.ts';

/** The escaping EJS applies to `<%= %>` output. */
const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&#34;', "'": '&#39;' })[char] ?? char);

// Link previews cache an image by URL: the content hash gives a re-shot thumbnail a new URL.
const thumbnailUrl = () => {
  const hash = createHash('sha256')
    .update(readFileSync(path.resolve(import.meta.dirname, '../public/thumbnail.jpg')))
    .digest('hex');
  return new URL(`/thumbnail.jpg?v=${hash.slice(0, 8)}`, appConfig.frontendUrl).href;
};

const tagline = () => {
  const read = (file: string) =>
    JSON.parse(readFileSync(path.resolve(import.meta.dirname, `../../shared/locales/en/${file}.json`), 'utf8')) as Record<string, string>;
  return { ...read('common'), ...read('common.app') }['tagline.text'];
};

/** Fills the `<%= key %>` placeholders of index.html from appConfig. */
export const indexHtml = (): Plugin => {
  const data: Record<string, string> = {
    title: appConfig.name,
    description: appConfig.description,
    keywords: appConfig.keywords,
    author: appConfig.company.name,
    url: appConfig.frontendUrl,
    apiUrl: appConfig.apiUrl,
    thumbnailUrl: thumbnailUrl(),
    thumbnailAlt: `${appConfig.name}: ${tagline()}`,
  };
  return {
    name: 'index-html',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace(/<%=\s*(\w+)\s*%>/g, (placeholder, key: string) => (key in data ? escapeHtml(data[key]) : placeholder)),
    },
  };
};

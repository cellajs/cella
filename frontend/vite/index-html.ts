// review status:unreviewed

import type { Plugin } from 'vite';

/** The escaping EJS applies to `<%= %>` output. */
const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&#34;', "'": '&#39;' })[char] ?? char);

/** Fills the `<%= key %>` placeholders of index.html from `data`. */
export const indexHtml = (data: Record<string, string>): Plugin => ({
  name: 'index-html',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => html.replace(/<%=\s*(\w+)\s*%>/g, (placeholder, key: string) => (key in data ? escapeHtml(data[key]) : placeholder)),
  },
});

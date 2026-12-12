// review:flipvanhaaren status:reviewed (2026-12-12, 30f3a048)

import { createCn } from 'cnfast';

/** A faster `twMerge(clsx(...))`; the default groups already read `text-md` as a font size. */
export const cn = createCn({
  extend: {
    theme: { container: ['measure', 'page', 'aside', 'content', 'sidebar', 'sidebar-collapsed', 'nav-sheet'] },
    classGroups: {
      'text-color': ['soft-text'],
      'bg-color': ['soft-bg'],
      'border-color': ['soft-border', 'soft-border-strong'],
      'text-decoration': ['link-inline'],
      'text-decoration-color': ['link-decoration'],
      shadow: ['shadow-floating'],
      intent: [{ intent: ['primary', 'brand', 'destructive', 'success', 'info', 'warning'] }],
    },
  },
});

// review status:unreviewed

import { createCn } from 'cnfast';

/** A faster `twMerge(clsx(...))`; the default groups already read `text-2xs` and `text-md` as font sizes. */
export const cn = createCn({
  extend: {
    theme: { container: ['measure', 'page', 'aside', 'content'] },
    classGroups: {
      'text-color': ['soft-text', 'soft-text-strong', 'soft-text-stronger'],
      'bg-color': ['soft-bg', 'soft-bg-hover', 'soft-bg-strong', 'soft-bg-stronger'],
      'bg-image': ['soft-gradient'],
      'border-color': ['soft-border', 'soft-border-medium', 'soft-border-strong'],
      'text-decoration': ['link-inline'],
      'text-decoration-color': ['link-decoration', 'link-decoration-strong'],
      shadow: ['shadow-floating'],
      intent: [{ intent: ['primary', 'brand', 'destructive', 'success', 'info', 'secondary', 'warning'] }],
    },
  },
});

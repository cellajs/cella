// review:reviewed by:flipvanhaaren (2026-12-12, 30f3a048)

import { createCn } from 'cnfast';

/** A faster `twMerge(clsx(...))`; the default groups already read `text-md` as a font size. */
export const cn = createCn({
  extend: {
    theme: { container: ['measure', 'page', 'aside', 'content', 'sidebar', 'sidebar-collapsed', 'nav-sheet'] },
    classGroups: {
      'text-color': ['soft-text'],
      'bg-color': ['soft-bg'],
      'bg-image': ['bg-hover-layer'],
      'border-color': ['soft-border', 'soft-border-strong'],
      'text-decoration': ['link-inline'],
      'text-decoration-color': ['link-decoration'],
      shadow: ['shadow-floating'],
      intent: [{ intent: ['primary', 'brand', 'destructive', 'success', 'info', 'warning', 'muted-foreground'] }],
      glass: ['glass'],
      'spotlight-lift': ['spotlight-lift'],
      'menu-columns': ['menu-columns'],
      'sidebar-sticky-row': ['sidebar-sticky-row'],
    },
    // A utility of several declarations sorts before a single-property one: it drops the base classes it replaces.
    conflictingClassGroups: {
      glass: ['bg-color', 'border-color', 'backdrop-blur'],
      'spotlight-lift': ['position', 'z'],
      'menu-columns': ['gap', 'px'],
      'sidebar-sticky-row': ['position'],
    },
  },
});

// review status:unreviewed

import type { LensDefinition } from './define.ts';

/** Append new lenses at the end, never reorder or remove an entry: index + 1 is a lens's schema version. */
export const lenses: readonly LensDefinition[] = [
  // attachmentNameToTitle,
];

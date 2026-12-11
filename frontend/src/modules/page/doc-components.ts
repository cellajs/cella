// review status:unreviewed

import type { ComponentType } from 'react';

/** A module of its own: `content.ts` accepts a new glob without a reload. */
export const docComponentModules = import.meta.glob<ComponentType>('/src/content/docs/**/*.{md,mdx}', { import: 'default' });

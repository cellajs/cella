// review status:unreviewed

import { z } from 'zod';

const entityViewModes = ['grid', 'table'] as const;

export type EntityViewMode = (typeof entityViewModes)[number];

/** A channel list's `view` search param; add `view: 'grid'` to the route's stripped defaults. */
export const entityViewSearchParam = z.enum(entityViewModes).default('grid').catch('grid');

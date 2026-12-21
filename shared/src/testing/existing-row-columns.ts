// review:unreviewed

import { hierarchy } from '../../config/hierarchy-config.ts';

/** A publication date where the type declares drafts: the engine refuses a row without one. */
export const existingRowColumns = (entityType: string): Record<string, string> => ({
  ...(hierarchy.canDraft(entityType) && { publishedAt: '2026-01-01T00:00:00.000Z' }),
});

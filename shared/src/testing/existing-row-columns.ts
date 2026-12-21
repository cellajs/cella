// review:unreviewed

import { hierarchy } from '../../config/hierarchy-config.ts';

/** Publication timestamp for drafting types; the permission engine rejects rows without one. */
export const existingRowColumns = (entityType: string): Record<string, string> => ({
  ...(hierarchy.canDraft(entityType) && { publishedAt: '2026-01-01T00:00:00.000Z' }),
});

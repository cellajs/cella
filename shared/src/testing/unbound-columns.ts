// review:unreviewed

import { hierarchy } from '../../config/hierarchy-config.ts';
import { productBindingOf } from '../permissions/bound-rows.ts';

/** The bound host column of a bound `entityType` set to null: a row of a bound type without the column is refused. */
export const unboundColumns = (entityType: string): Record<string, null> => {
  const binding = productBindingOf(entityType);
  return binding ? { [binding.column]: null } : {};
};

/** `unboundColumns` and, where the type declares drafts, a publication date: the engine refuses a row without one. */
export const existingRowColumns = (entityType: string): Record<string, string | null> => ({
  ...unboundColumns(entityType),
  ...(hierarchy.canDraft(entityType) && { publishedAt: '2026-01-01T00:00:00.000Z' }),
});

import { hierarchy } from '../../config/hierarchy-config.ts';
import { productBindingOf } from '../permissions/bound-rows.ts';

/**
 * The host column of `entityType`, null, for the row data a test builds of the app's types: an app may bind the type,
 * and a row of a bound type that leaves the column out is refused and kept off the sync paths. Empty in the template,
 * which binds no type.
 */
export const unboundColumns = (entityType: string): Record<string, null> => {
  const binding = productBindingOf(entityType);
  return binding ? { [binding.column]: null } : {};
};

/** {@link unboundColumns} and a publication date where the type declares drafts: the engine refuses a row without it. */
export const liveRowColumns = (entityType: string): Record<string, string | null> => ({
  ...unboundColumns(entityType),
  ...(hierarchy.canDraft(entityType) && { publishedAt: '2026-01-01T00:00:00.000Z' }),
});

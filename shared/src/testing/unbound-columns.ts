import { bindingOf } from '../permissions/bound-rows.ts';

/**
 * The binding column of `entityType`, null, for the row data a test builds of the app's types: an app may bind the type,
 * and a row of a bound type that leaves the column out is refused and kept off the sync paths. Empty in the template,
 * which binds no type.
 */
export const unboundColumns = (entityType: string): Record<string, null> => {
  const binding = bindingOf(entityType);
  return binding ? { [binding.column]: null } : {};
};

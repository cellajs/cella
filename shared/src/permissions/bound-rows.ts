// review:unreviewed

import { appConfig } from '../config-builder/app-config.ts';
import type { ProductBinding } from '../config-builder/types.ts';
import type { RowToCheck } from './engine/types.ts';

/** The product binding that makes `entityType` a bound type; undefined for a type none names. */
export const productBindingOf = (
  entityType: string,
  productBindings: readonly ProductBinding[] = appConfig.productBindings,
): ProductBinding | undefined => productBindings.find((binding) => binding.boundProductType === entityType);

const hostIdIn = (entityType: string, row: Record<string, unknown> | undefined, productBindings?: readonly ProductBinding[]) => {
  const binding = productBindingOf(entityType, productBindings);
  if (!binding || !row) return null;
  const hostId = row[binding.column];
  if (hostId === null) return null;
  return typeof hostId === 'string' ? hostId : undefined;
};

/**
 * The id of the host row a row to check names. Null for an unbound type, a row that names no host, and a row without
 * `fields`, which stands for the type's unbound rows: a list filter or a create button asks about one.
 * @returns undefined when the bound host column is left out or holds no string, which the engine refuses: it cannot tell
 * a bound row from one that is not.
 */
export const boundHostIdOf = (row: RowToCheck, productBindings?: readonly ProductBinding[]): string | null | undefined =>
  hostIdIn(row.entityType, row.fields, productBindings);

/**
 * Whether a row of a bound type may be bound: its bound host column is set or left out.
 * No sync path of its own type carries such a row.
 */
export const isBoundRow = (entityType: string, row: Record<string, unknown>, productBindings?: readonly ProductBinding[]): boolean =>
  hostIdIn(entityType, row, productBindings) !== null;

/** The row with its bound host column cleared, for the cells of the bound type. */
export const unboundRow = (row: RowToCheck, productBindings?: readonly ProductBinding[]): RowToCheck => {
  const binding = productBindingOf(row.entityType, productBindings);
  return binding && row.fields ? { ...row, fields: { ...row.fields, [binding.column]: null } } : row;
};

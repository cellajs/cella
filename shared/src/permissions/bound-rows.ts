import { appConfig } from '../config-builder/app-config.ts';
import type { ProductBinding } from '../config-builder/types.ts';
import type { RowToCheck } from './engine/types.ts';

/** The product binding that makes `entityType` a bound type; undefined for a type none names. */
export const productBindingOf = (
  entityType: string,
  productBindings: readonly ProductBinding[] = appConfig.productBindings ?? [],
): ProductBinding | undefined => productBindings.find((binding) => binding.boundProductType === entityType);

/** The host id `row` names, as {@link boundHostIdOf} reads it. */
const hostIdIn = (entityType: string, row: Record<string, unknown> | undefined, productBindings?: readonly ProductBinding[]) => {
  const binding = productBindingOf(entityType, productBindings);
  if (!binding || !row) return null;
  const hostId = row[binding.column];
  if (hostId === null) return null;
  return typeof hostId === 'string' ? hostId : undefined;
};

/**
 * The id of the host row a row to check names. Null for a type no product binding names, a row that names no host, or
 * one without `fields`, which describes the type's rows that are not bound: a list filter or a create button
 * asks about one. Undefined for a row that leaves the host column out or holds no string in it, which the engine
 * refuses: it cannot tell a bound row from one that is not.
 */
export const boundHostIdOf = (row: RowToCheck, productBindings?: readonly ProductBinding[]): string | null | undefined =>
  hostIdIn(row.entityType, row.fields, productBindings);

/**
 * Whether a row of `entityType` may be bound, which no sync path of its own type carries: one that names a host row, or
 * leaves the host column out.
 */
export const isBoundRow = (entityType: string, row: Record<string, unknown>, productBindings?: readonly ProductBinding[]): boolean =>
  hostIdIn(entityType, row, productBindings) !== null;

/** The row with its host column cleared, for the cells of the bound type. */
export const unboundRow = (row: RowToCheck, productBindings?: readonly ProductBinding[]): RowToCheck => {
  const binding = productBindingOf(row.entityType, productBindings);
  return binding && row.fields ? { ...row, fields: { ...row.fields, [binding.column]: null } } : row;
};

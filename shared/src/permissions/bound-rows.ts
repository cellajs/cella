import { appConfig } from '../config-builder/app-config.ts';
import type { ProductBinding } from '../config-builder/types.ts';
import type { SubjectForPermission } from './engine/types.ts';

/** The product binding that makes `entityType` a bound type; undefined for a type none names. */
export const bindingOf = (
  entityType: string,
  productBindings: readonly ProductBinding[] = appConfig.productBindings ?? [],
): ProductBinding | undefined => productBindings.find((binding) => binding.boundProductType === entityType);

/**
 * The id of the host row a subject's row names. Null for a type no product binding names, a row that names no host, or
 * a subject without a row, which describes the type's rows that are not bound: a collection scope or a create button
 * asks about one. Undefined for a row that leaves the binding column out or holds no string in it, which the engine
 * refuses: it cannot tell a bound row from one that is not.
 */
export const boundHostIdOf = (subject: SubjectForPermission, productBindings?: readonly ProductBinding[]): string | null | undefined => {
  const binding = bindingOf(subject.entityType, productBindings);
  if (!binding || !subject.row) return null;
  const hostId = subject.row[binding.column];
  if (hostId === null) return null;
  return typeof hostId === 'string' ? hostId : undefined;
};

/** Whether a row of `entityType` names a host row: a bound row, which no sync path of its own type carries. */
export const isBoundRow = (entityType: string, row: Record<string, unknown>, productBindings?: readonly ProductBinding[]): boolean => {
  const binding = bindingOf(entityType, productBindings);
  return !!binding && row[binding.column] != null;
};

/** The subject with its binding column cleared, for the cells of the bound type. */
export const unboundSubject = (subject: SubjectForPermission, productBindings?: readonly ProductBinding[]): SubjectForPermission => {
  const binding = bindingOf(subject.entityType, productBindings);
  return binding && subject.row ? { ...subject, row: { ...subject.row, [binding.column]: null } } : subject;
};

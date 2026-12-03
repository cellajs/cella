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
 * a subject without a row (a row not written yet, such as a create button asks about). Undefined for a row that leaves
 * the binding column out, which the engine refuses: it cannot tell a bound row from one that is not.
 */
export const boundHostIdOf = (subject: SubjectForPermission, productBindings?: readonly ProductBinding[]): string | null | undefined => {
  const binding = bindingOf(subject.entityType, productBindings);
  if (!binding || !subject.row) return null;
  const hostId = subject.row[binding.column];
  if (hostId === undefined) return undefined;
  return typeof hostId === 'string' ? hostId : null;
};

/** The subject with its binding column cleared, for the bound type's own cells. */
export const unboundSubject = (subject: SubjectForPermission, productBindings?: readonly ProductBinding[]): SubjectForPermission => {
  const binding = bindingOf(subject.entityType, productBindings);
  return binding && subject.row ? { ...subject, row: { ...subject.row, [binding.column]: null } } : subject;
};

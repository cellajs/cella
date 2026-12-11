// review status:unreviewed

import { replaceEqualDeep } from '@tanstack/react-query';

type WithIncluded = { included?: Record<string, unknown> };

/** `structuralSharing` for detail queries: data that omits an `included` field keeps the cached value. */
export function preserveIncluded(oldData: unknown, newData: unknown): unknown {
  const oldEntity = oldData as WithIncluded | undefined;
  const newEntity = newData as WithIncluded;

  if (!oldEntity?.included || !newEntity) return replaceEqualDeep(oldData, newData);

  return replaceEqualDeep(oldData, { ...newEntity, included: { ...oldEntity.included, ...newEntity.included } });
}

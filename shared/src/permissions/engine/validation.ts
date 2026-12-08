import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';
import type { Binding, RowToCheck } from './types.ts';

/**
 * Refuses a row to check whose entity type `entityGuards` does not know, or whose id is blank. The engine passes its
 * own hierarchy, possibly synthetic: a row whose entity type exists only in a fixture still validates.
 * @throws Error naming `Row[index]`
 */
export const validateRowToCheck = (row: RowToCheck, index: number | undefined, entityGuards: Pick<EntityHierarchy, 'getKind'>): void => {
  const prefix = index !== undefined ? `Row[${index}]` : 'Row';

  if (!row.entityType) {
    throw new Error(`[Permission] ${prefix} missing entityType`);
  }

  if (!entityGuards.getKind(row.entityType)) {
    throw new Error(`[Permission] ${prefix} has invalid entityType: ${row.entityType}`);
  }

  if (row.id !== undefined && (typeof row.id !== 'string' || row.id.trim() === '')) {
    throw new Error(`[Permission] ${prefix} invalid id`);
  }
};

/**
 * Refuses a binding the engine cannot index: one without a `channelType`, a string `role` or a `channelId`.
 * @throws Error naming `Binding[index]`
 */
export const validateBinding = <T extends Binding>(binding: T, index: number): void => {
  if (!binding.channelType) {
    throw new Error(`[Permission] Binding[${index}] missing channelType`);
  }

  if (!binding.role || typeof binding.role !== 'string') {
    throw new Error(`[Permission] Binding[${index}] missing or invalid role`);
  }

  if (!binding.channelId) {
    throw new Error(`[Permission] Binding[${index}] missing channelId`);
  }
};

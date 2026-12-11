// review status:unreviewed

import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';
import type { Binding, RowToCheck } from './types.ts';

/**
 * Refuses a blank id or an entity type unknown to `entityHierarchy`, the engine's own hierarchy, which may be a fixture's.
 * @throws Error naming `Row[index]`
 */
export const validateRowToCheck = (row: RowToCheck, index: number | undefined, entityHierarchy: Pick<EntityHierarchy, 'getKind'>): void => {
  const prefix = index !== undefined ? `Row[${index}]` : 'Row';

  if (!row.entityType) {
    throw new Error(`[Permission] ${prefix} missing entityType`);
  }

  if (!entityHierarchy.getKind(row.entityType)) {
    throw new Error(`[Permission] ${prefix} has invalid entityType: ${row.entityType}`);
  }

  if (row.id !== undefined && (typeof row.id !== 'string' || row.id.trim() === '')) {
    throw new Error(`[Permission] ${prefix} invalid id`);
  }
};

/**
 * Refuses a binding the engine cannot index.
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

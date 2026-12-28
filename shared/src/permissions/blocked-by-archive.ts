// review:unreviewed

import type { EntityActionType } from '../../types.ts';
import type { EntityHierarchy } from '../config-builder/entity-hierarchy.ts';
import { resolveHierarchy } from './engine/resolve-hierarchy.ts';
import type { RowToCheck } from './engine/types.ts';

/**
 * Whether a write is rejected because the target channel (for updates) or any ancestor in `archivedIds` is archived.
 * Channel deletes and the organization itself are never blocked by archive state.
 */
export const isBlockedByArchive = (
  action: EntityActionType,
  row: RowToCheck,
  archivedIds: ReadonlySet<string>,
  entityHierarchy?: EntityHierarchy,
): boolean => {
  if (action === 'read') return false;
  const hierarchy = resolveHierarchy(entityHierarchy);
  const editsChannel = hierarchy.isChannel(row.entityType) && action !== 'create' && action !== 'delete';
  if (editsChannel && row.fields?.archived === true) return true;

  return hierarchy.getOrderedAncestors(row.entityType).some((ancestor) => {
    const id = ancestor === 'organization' ? null : row.channelIds[ancestor];
    return !!id && archivedIds.has(id);
  });
};

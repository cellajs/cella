// review:unreviewed

import type { EntityActionType } from '../../types.ts';
import type { EntityHierarchy } from '../config-builder/entity-hierarchy.ts';
import { resolveHierarchy } from './engine/resolve-hierarchy.ts';
import type { RowToCheck } from './engine/types.ts';

/**
 * Whether a write is refused because a channel it acts in is archived: every ancestor of the row counts.
 * A channel's own row counts for a change of it, never for its own delete, and the organization is never archived.
 * `archivedIds` holds the organization's archived channel ids.
 */
export const archiveCloses = (
  action: EntityActionType,
  row: RowToCheck,
  archivedIds: ReadonlySet<string>,
  entityHierarchy?: EntityHierarchy,
): boolean => {
  if (action === 'read') return false;
  const { hierarchy } = resolveHierarchy(entityHierarchy);
  const editsChannel = hierarchy.isChannel(row.entityType) && action !== 'create' && action !== 'delete';
  if (editsChannel && row.fields?.archived === true) return true;

  return hierarchy.getOrderedAncestors(row.entityType).some((ancestor) => {
    const id = ancestor === 'organization' ? null : row.channelIds[ancestor];
    return !!id && archivedIds.has(id);
  });
};

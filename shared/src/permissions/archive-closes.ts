import type { EntityActionType } from '../../types.ts';
import { type HierarchyOverrides, resolveHierarchy } from './engine/resolve-hierarchy.ts';
import type { RowToCheck } from './engine/types.ts';

/**
 * Whether a write is refused because a channel it acts in is archived. `archivedIds` holds the organization's archived
 * channel ids. Every ancestor of the row counts: an archived channel closes everything below it. A channel's own
 * row counts for a change of it, never for its own delete, and the organization is never archived.
 */
export const archiveCloses = (
  action: EntityActionType,
  row: RowToCheck,
  archivedIds: ReadonlySet<string>,
  overrides?: HierarchyOverrides,
): boolean => {
  if (action === 'read') return false;
  const { hierarchy } = resolveHierarchy(overrides);
  const ownRow = hierarchy.isChannel(row.entityType) && action !== 'create' && action !== 'delete';
  if (ownRow && row.fields?.archived === true) return true;

  return hierarchy.getOrderedAncestors(row.entityType).some((ancestor) => {
    const id = ancestor === 'organization' ? null : row.channelIds[ancestor];
    return !!id && archivedIds.has(id);
  });
};

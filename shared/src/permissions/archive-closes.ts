import type { EntityActionType } from '../../types.ts';
import { type HierarchyOverrides, resolveHierarchy } from './engine/resolve-hierarchy.ts';
import type { SubjectForPermission } from './engine/types.ts';

/**
 * Whether a write is refused because a channel it acts in is archived. `archivedIds` holds the organization's archived
 * channel ids. Every ancestor of the subject counts: an archived channel closes everything below it. A channel's own
 * row counts for a change of it, never for its own delete, and the organization is never archived.
 */
export const archiveCloses = (
  action: EntityActionType,
  subject: SubjectForPermission,
  archivedIds: ReadonlySet<string>,
  overrides?: HierarchyOverrides,
): boolean => {
  if (action === 'read') return false;
  const { hierarchy } = resolveHierarchy(overrides);
  const ownRow = hierarchy.isChannel(subject.entityType) && action !== 'create' && action !== 'delete';
  if (ownRow && subject.row?.archived === true) return true;

  return hierarchy.getOrderedAncestors(subject.entityType).some((ancestor) => {
    const id = ancestor === 'organization' ? null : subject.channelIds[ancestor];
    return !!id && archivedIds.has(id);
  });
};

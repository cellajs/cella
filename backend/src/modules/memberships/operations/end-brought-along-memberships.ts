import { type MenuSection, menuSections } from 'shared';
import { baseDb } from '#/db/db';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { deleteUnheldBroughtAlongMemberships, type MenuParentTypes } from '#/modules/memberships/memberships-queries';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

/** Each channel type below the organization that `menuStructure` nests others under, with those types. */
const menuParentTypes = (sections: readonly MenuSection[]): MenuParentTypes[] => {
  const parents = new Map<MenuSection['entityType'], MenuParentTypes>();
  for (const { entityType, subentityType } of sections) {
    // The organization's row ends by its own rule: no membership left below it, of any type.
    if (!subentityType || entityType === 'organization') continue;
    const parent = parents.get(entityType) ?? { channelType: entityType, childTypes: [] };
    parent.childTypes.push(subentityType);
    parents.set(entityType, parent);
  }
  return [...parents.values()];
};

/**
 * Ends each membership of these users in the organization that another brought along (`broughtAlong`) once they hold
 * none left that brings it: a membership of a menu child under it, for a menu parent's; any other in the organization,
 * for the organization's. A row given directly, or one whose mark a role change cleared, stays. Run after the commit
 * that ended a membership below: safe to repeat.
 * @returns The ids of the memberships that ended.
 */
export const endBroughtAlongMemberships = async (
  { organizationId, userIds }: { organizationId: string; userIds: string[] },
  sections: readonly MenuSection[] = menuSections,
) => {
  if (userIds.length === 0) return [];
  const ended = await deleteUnheldBroughtAlongMemberships(dbCtx, { organizationId, userIds, menuParents: menuParentTypes(sections) });

  for (const userId of new Set(ended.map((membership) => membership.userId))) invalidateCache.user(userId);
  if (ended.length) log.info('Brought-along memberships ended', { organizationId, count: ended.length });
  return ended.map(({ id }) => id);
};

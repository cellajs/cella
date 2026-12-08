import { type MenuSection, menuSections } from 'shared';
import { baseDb } from '#/db/db';
import { deleteUnheldBroughtAlongMemberships, type MenuParentTypes } from '#/modules/memberships/memberships-queries';
import { afterMembershipsRemoved } from '#/modules/memberships/operations/delete-memberships';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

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
 * Ends the users' `broughtAlong` memberships nothing they hold brings along; the organization's last admin stays.
 * Run after the commit that ended a membership below; safe to repeat.
 * @returns The ids of the memberships that ended.
 */
export const endBroughtAlongMemberships = async (
  { organizationId, userIds }: { organizationId: string; userIds: string[] },
  sections: readonly MenuSection[] = menuSections,
) => {
  const menuParents = menuParentTypes(sections);
  const ended: { id: string; userId: string }[] = [];
  for (const userId of new Set(userIds)) {
    try {
      ended.push(...(await deleteUnheldBroughtAlongMemberships(dbCtx, { organizationId, userId, menuParents })));
    } catch (error) {
      log.error('Ending brought-along memberships failed', { error, organizationId, userId });
    }
  }

  afterMembershipsRemoved(ended);
  if (ended.length) log.info('Brought-along memberships ended', { organizationId, count: ended.length });
  return ended.map(({ id }) => id);
};

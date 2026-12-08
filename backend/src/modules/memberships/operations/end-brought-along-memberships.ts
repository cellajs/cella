import { type MenuSection, menuSections } from 'shared';
import { baseDb } from '#/db/db';
import {
  deleteUnheldBroughtAlongMemberships,
  findHoldersOfUnheldBroughtAlongMemberships,
  type MenuParentTypes,
} from '#/modules/memberships/memberships-queries';
import { afterMembershipsRemoved } from '#/modules/memberships/operations/delete-memberships';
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
 * Ends each membership in the organization that another brought along (`broughtAlong`) once its holder has none left
 * that brings it: a membership of a menu child under it, for a menu parent's; any other in the organization,
 * for the organization's. A row given directly, or one whose mark a role change cleared, stays, and so does the
 * organization's last admin, unmarked. Each person ends in a transaction of their own: a failure leaves the others'
 * ends standing and is logged. Run after the commit that ended a membership below: safe to repeat.
 * @param userIds - Whose rows to check. Left out after a channel's delete, whose cascade names nobody: the
 *   organization's rows then tell who holds one to end.
 * @returns The ids of the memberships that ended.
 */
export const endBroughtAlongMemberships = async (
  { organizationId, userIds }: { organizationId: string; userIds?: string[] },
  sections: readonly MenuSection[] = menuSections,
) => {
  const menuParents = menuParentTypes(sections);
  const holders = userIds ?? (await findHoldersOfUnheldBroughtAlongMemberships(dbCtx, { organizationId, menuParents }));
  const ended: { id: string; userId: string }[] = [];
  for (const userId of new Set(holders)) {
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

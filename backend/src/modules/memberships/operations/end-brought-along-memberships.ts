// review status:unreviewed

import { baseDb } from '#/db/db';
import { deleteUnheldBroughtAlongMemberships, findHoldersOfUnheldBroughtAlongMemberships } from '#/modules/memberships/memberships-queries';
import { afterMembershipsRemoved } from '#/modules/memberships/operations/delete-memberships';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

/**
 * Ends each organization membership that another brought along (`broughtAlong`) once its holder has no other in the
 * organization. A row given directly, or one whose mark a role change cleared, stays, and so does the organization's
 * last admin, unmarked. Each person ends in a transaction of their own: a failure leaves the others' ends standing and
 * is logged. Run after the commit that ended a membership below: safe to repeat.
 * @param userIds - Whose rows to check. Left out after a channel's delete, whose cascade names nobody: the
 *   organization's rows then tell who holds one to end.
 * @returns The ids of the memberships that ended.
 */
export const endBroughtAlongMemberships = async ({ organizationId, userIds }: { organizationId: string; userIds?: string[] }) => {
  const holders = userIds ?? (await findHoldersOfUnheldBroughtAlongMemberships(dbCtx, { organizationId }));
  const ended: { id: string; userId: string }[] = [];
  for (const userId of new Set(holders)) {
    try {
      ended.push(...(await deleteUnheldBroughtAlongMemberships(dbCtx, { organizationId, userId })));
    } catch (error) {
      log.error('Ending brought-along memberships failed', { error, organizationId, userId });
    }
  }

  afterMembershipsRemoved(ended);
  if (ended.length) log.info('Brought-along memberships ended', { organizationId, count: ended.length });
  return ended.map(({ id }) => id);
};

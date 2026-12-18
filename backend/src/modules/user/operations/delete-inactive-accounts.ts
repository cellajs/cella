// review:unreviewed

import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { deleteAccounts } from '#/modules/user/operations/delete-accounts';
import { findInactiveAccountIds } from '#/modules/user/user-queries';
import { isoDateAgo } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

/** Accounts one transaction deletes at most. */
const batchSize = 100;

/**
 * Deletes the accounts with no membership, no invitation and no system role whose holder was last seen over
 * `inactiveAccountDays` ago. What an account wrote keeps its writer: the actor row stays, as after any account delete.
 */
export async function deleteInactiveAccounts(ctx: DbContext): Promise<void> {
  const seenBefore = isoDateAgo(new TimeSpan(appConfig.retention.inactiveAccountDays, 'd'));
  let deleted = 0;
  let userIds: string[];
  do {
    userIds = await findInactiveAccountIds(ctx, { seenBefore, limit: batchSize });
    if (userIds.length) await deleteAccounts(ctx, { userIds });
    deleted += userIds.length;
  } while (userIds.length > 0);
  if (deleted) log.info('Inactive accounts deleted', { count: deleted });
}

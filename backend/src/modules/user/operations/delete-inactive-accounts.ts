// review:unreviewed

import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { writeTransaction } from '#/db/write-transaction';
import { closeDeletedSessions, deleteAccountRows } from '#/modules/user/operations/delete-accounts';
import { findInactiveAccountIds, lockInactiveAccountIds } from '#/modules/user/user-queries';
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
  for (;;) {
    const candidateIds = await findInactiveAccountIds(ctx, { seenBefore, limit: batchSize });
    if (!candidateIds.length) break;
    const userIds = await writeTransaction(ctx, async (txCtx) => {
      // Read again under the lock: an account that signed in or joined since the first read stays.
      const ids = await lockInactiveAccountIds(txCtx, { seenBefore, ids: candidateIds });
      if (ids.length) await deleteAccountRows(txCtx, { userIds: ids });
      return ids;
    });
    closeDeletedSessions(userIds);
    deleted += userIds.length;
  }
  if (deleted) log.info('Inactive accounts deleted', { count: deleted });
}

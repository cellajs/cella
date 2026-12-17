// review:unreviewed

import type { UserContext } from '#/core/context';
import { deleteSubmissionsByIds } from '#/modules/submissions/submissions-queries';

/** Deletes submissions by id; an id without a submission comes back in `refusedIds`. */
export async function deleteSubmissionsOp(ctx: UserContext, ids: string[]) {
  const deleted = new Set((await deleteSubmissionsByIds(ctx, { ids })).map(({ id }) => id));

  return { results: [], refusedIds: ids.filter((id) => !deleted.has(id)) };
}

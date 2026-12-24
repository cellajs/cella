// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { UserContext } from '#/core/context';
import { findSubmissionsPage } from '#/modules/submissions/submissions-queries';
import type { submissionListQuerySchema } from '#/modules/submissions/submissions-schema';
import type { PageSlice } from '#/utils/list-page';

/** A page of the submissions of every kind, searched by address, and the total. */
export async function listSubmissionsOp(ctx: UserContext, input: z.infer<typeof submissionListQuerySchema>, { offset, limit }: PageSlice) {
  const { q, orderBy } = input;
  return findSubmissionsPage(ctx, { q, ...orderBy, limit, offset });
}

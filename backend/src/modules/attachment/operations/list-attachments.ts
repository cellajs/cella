// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { SQL } from 'drizzle-orm';
import type { OrgContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { rowsBelowWhere } from '#/db/utils/rows-below';
import { sharedQueryWhere } from '#/db/utils/share-columns';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { attachmentKindsWhere, findAttachmentsPage } from '#/modules/attachment/attachment-queries';
import type { attachmentListQuerySchema } from '#/modules/attachment/attachment-schema';
import { listedProductsWhere } from '#/permissions/readable-rows';
import type { PageSlice } from '#/utils/list-page';
import { projectTombstones, seqRangeOf } from '#/utils/seq-range';

/** The attachments the caller may read in the organization; a range fetch also returns deleted rows, as tombstones. */
export async function listAttachmentsOp(ctx: OrgContext, input: z.infer<typeof attachmentListQuerySchema>, { offset, limit }: PageSlice) {
  const organizationId = ctx.var.organization.id;
  const { q, orderBy, channelId, shared, kinds } = input;
  const range = seqRangeOf(input);

  const filters: SQL[] = [listedProductsWhere(ctx, attachmentsTable, { includeTombstones: !!range })];

  // A `channelId` narrows the read to rows at or below it, besides the read grants; the organization's own id narrows nothing.
  const narrowed = !!channelId && channelId !== organizationId;
  const belowWhere = narrowed ? rowsBelowWhere(attachmentsTable, 'attachment', channelId) : undefined;
  if (belowWhere) filters.push(belowWhere);
  const sharedWhere = sharedQueryWhere(attachmentsTable, shared);
  if (sharedWhere) filters.push(sharedWhere);
  if (kinds.length) filters.push(attachmentKindsWhere(kinds));

  const { items: rawItems, total } = await tenantRead(ctx, (readCtx) =>
    findAttachmentsPage(readCtx, {
      filters,
      unfiltered: !narrowed && shared === undefined && kinds.length === 0,
      q,
      ...orderBy,
      limit,
      offset,
      range,
    }),
  );

  return { items: projectTombstones('attachment', await withActorRefs(ctx, rawItems)), total };
}

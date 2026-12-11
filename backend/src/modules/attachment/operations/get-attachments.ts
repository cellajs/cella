// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { eq, type SQL } from 'drizzle-orm';
import { readGrants, readsWholeChannel } from 'shared';
import type { OrgContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { rowsBelowWhere } from '#/db/utils/rows-below';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { findAttachmentsPage } from '#/modules/attachment/attachment-queries';
import type { attachmentListQuerySchema } from '#/modules/attachment/attachment-schema';
import { accessFrom } from '#/permissions/access';
import { listedProductsWhere } from '#/permissions/readable-rows';
import type { PageWindow } from '#/utils/list-page';
import { projectTombstones, seqRangeOf } from '#/utils/seq-range';

type GetAttachmentsInput = z.infer<typeof attachmentListQuerySchema>;

/** The attachments the caller may read in the organization; a range read also returns deleted rows, as tombstones. */
export async function getAttachmentsOp(ctx: OrgContext, input: GetAttachmentsInput, { offset, limit }: PageWindow) {
  const organizationId = ctx.var.organization.id;
  const { q, orderBy, channelId, shared } = input;
  const range = seqRangeOf(input);

  const filters: SQL[] = [listedProductsWhere(ctx, attachmentsTable)];
  // Only a reader of every attachment in the organization gets the total from the organization's counter.
  const readsWhole = readsWholeChannel(readGrants(accessFrom(ctx), 'attachment', organizationId), { organization: organizationId });

  // A `channelId` narrows the read to rows at or below it, besides the read grants; the organization's own id narrows nothing.
  const narrowed = !!channelId && channelId !== organizationId;
  const belowWhere = narrowed ? rowsBelowWhere(attachmentsTable, 'attachment', channelId) : undefined;
  if (belowWhere) filters.push(belowWhere);
  if (shared !== undefined) filters.push(eq(attachmentsTable.shared, shared));

  const { items: rawItems, total } = await tenantRead(
    ctx,
    (readCtx) =>
      findAttachmentsPage(readCtx, {
        organizationId,
        filters,
        wholeOrganization: readsWhole && !narrowed && shared === undefined,
        q,
        ...orderBy,
        limit,
        offset,
        range,
      }),
    // A client hears of the rows deleted inside a range from their tombstones.
    { includeDeleted: !!range },
  );

  return { items: projectTombstones('attachment', await withActorRefs(ctx, rawItems)), total };
}

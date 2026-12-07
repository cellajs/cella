import type { z } from '@hono/zod-openapi';
import { eq, type SQL } from 'drizzle-orm';
import type { OrgContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-context';
import { requestScopeWhere } from '#/db/utils/request-scope';
import { buildSubtreeCoverWhere } from '#/db/utils/subtree-cover';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { findAttachmentsPaginated } from '#/modules/attachment/attachment-queries';
import type { attachmentListQuerySchema } from '#/modules/attachment/attachment-schema';
import { accessFrom } from '#/permissions/access';
import { resolveCollectionReadFilter } from '#/permissions/collection-scope';
import { buildCollectionReadWhere } from '#/permissions/row-predicates';
import type { PageWindow } from '#/utils/list-page';
import { projectTombstones, seqRangeOf } from '#/utils/seq-range';

type GetAttachmentsInput = z.infer<typeof attachmentListQuerySchema>;

/**
 * A page of the attachments the caller may read in the organization; `channelId` narrows it to one channel's subtree
 * and `shared` to the rows a share link opens or the others.
 * A range read (`afterSeq`, `untilSeq`) includes deleted rows, as tombstones.
 */
export async function getAttachmentsOp(ctx: OrgContext, input: GetAttachmentsInput, { offset, limit }: PageWindow) {
  const organizationId = ctx.var.organization.id;
  const { q, orderBy, channelId, shared } = input;
  const range = seqRangeOf(input);

  const access = accessFrom(ctx);
  const readFilter = resolveCollectionReadFilter(access, 'attachment', organizationId);
  const filters: SQL[] = [
    // Trusted tenant + organization predicate from guarded context, independent of RLS.
    requestScopeWhere(ctx, attachmentsTable, 'attachment'),
    buildCollectionReadWhere(readFilter, attachmentsTable, access, organizationId),
  ];

  // A channel narrows the read to the rows homed at or below it, on top of the read scope and never through it;
  // the organization itself covers every row.
  const narrowed = !!channelId && channelId !== organizationId;
  const subtreeWhere = narrowed ? buildSubtreeCoverWhere(attachmentsTable, 'attachment', channelId) : undefined;
  if (subtreeWhere) filters.push(subtreeWhere);
  if (shared !== undefined) filters.push(eq(attachmentsTable.shared, shared));

  const { items: rawItems, total } = await tenantRead(
    ctx,
    (readCtx) =>
      findAttachmentsPaginated(readCtx, {
        organizationId,
        filters,
        orgWide: readFilter.orgWide && !narrowed && shared === undefined,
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

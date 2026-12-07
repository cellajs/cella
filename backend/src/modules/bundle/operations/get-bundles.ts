import type { z } from '@hono/zod-openapi';
import { eq, type SQL } from 'drizzle-orm';
import type { OrgContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-context';
import { requestScopeWhere } from '#/db/utils/request-scope';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import { findBundlesPaginated } from '#/modules/bundle/bundle-queries';
import type { bundleListQuerySchema } from '#/modules/bundle/bundle-schema';
import { accessFrom } from '#/permissions/access';
import { resolveCollectionReadFilter } from '#/permissions/collection-scope';
import { buildCollectionReadWhere } from '#/permissions/row-predicates';
import type { PageWindow } from '#/utils/list-page';
import { projectTombstones, seqRangeOf } from '#/utils/seq-range';

type GetBundlesInput = z.infer<typeof bundleListQuerySchema>;

/**
 * A page of the bundles the caller created and may read in the organization, a system admin's too. A range read
 * (`afterSeq`, `untilSeq`) includes deleted rows, as tombstones.
 */
export async function getBundlesOp(ctx: OrgContext, input: GetBundlesInput, { offset, limit }: PageWindow) {
  const organizationId = ctx.var.organization.id;
  const { q, orderBy } = input;
  const range = seqRangeOf(input);

  const access = accessFrom(ctx);
  const readFilter = resolveCollectionReadFilter(access, 'bundle', organizationId);
  const filters: SQL[] = [
    requestScopeWhere(ctx, bundlesTable, 'bundle'),
    buildCollectionReadWhere(readFilter, bundlesTable, access, organizationId),
    eq(bundlesTable.createdBy, ctx.var.actor.id),
  ];

  const { items, total } = await tenantRead(ctx, (readCtx) => findBundlesPaginated(readCtx, { filters, q, ...orderBy, limit, offset, range }), {
    includeDeleted: !!range,
  });

  return { items: projectTombstones('bundle', await withActorRefs(ctx, items)), total };
}

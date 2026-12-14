// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { SQL } from 'drizzle-orm';
import type { OrgContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import { findBundlesPage } from '#/modules/bundle/bundle-queries';
import type { bundleListQuerySchema } from '#/modules/bundle/bundle-schema';
import { listedProductsWhere } from '#/permissions/readable-rows';
import type { PageWindow } from '#/utils/list-page';
import { projectTombstones, seqRangeOf } from '#/utils/seq-range';

/** A page of the bundles the caller may read in the organization. */
export async function getBundlesOp(ctx: OrgContext, input: z.infer<typeof bundleListQuerySchema>, { offset, limit }: PageWindow) {
  const { q, orderBy } = input;
  const range = seqRangeOf(input);

  const filters: SQL[] = [listedProductsWhere(ctx, bundlesTable)];

  const { items, total } = await tenantRead(ctx, (readCtx) => findBundlesPage(readCtx, { filters, q, ...orderBy, limit, offset, range }), {
    includeDeleted: !!range,
  });

  return { items: projectTombstones('bundle', await withActorRefs(ctx, items)), total };
}

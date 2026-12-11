// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import type { UserContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { listedTenantKinds } from '#/modules/tenants/tenant-restrictions';
import { findTenantsPage } from '#/modules/tenants/tenants-queries';
import type { tenantListQuerySchema } from '#/modules/tenants/tenants-schema';
import type { PageWindow } from '#/utils/list-page';

type GetTenantsInput = z.infer<typeof tenantListQuerySchema>;

/** A page of tenants and the total; without a `kind` filter, only the listed kinds. */
export async function getTenantsOp(ctx: UserContext, input: GetTenantsInput, { offset, limit }: PageWindow) {
  const { q, status, kind, orderBy } = input;
  const kinds = kind.length ? kind : listedTenantKinds();
  const { items, total } = await findTenantsPage(ctx, { q, status, kinds, ...orderBy, limit, offset });
  return { items: await withActorRefs(ctx, items), total };
}

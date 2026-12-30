// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { organizationRole } from '#/modules/service-accounts/helpers/organization-role';
import { servedServiceAccount } from '#/modules/service-accounts/service-accounts-db';
import { findServiceAccountsPage } from '#/modules/service-accounts/service-accounts-queries';
import { getValidChannel } from '#/permissions/get-valid-channel';
import type { listQuerySchema } from '#/schemas';
import type { PageSlice } from '#/utils/list-page';

/** A page of the organization's service accounts, for a caller who may update the organization. */
export async function listServiceAccountsOp(ctx: UserContext & OrgContext, { q }: z.infer<typeof listQuerySchema>, { offset, limit }: PageSlice) {
  await getValidChannel(ctx, ctx.var.organizationId, 'organization', 'update');
  const { items, total } = await findServiceAccountsPage(ctx, { q, offset, limit, organizationId: ctx.var.organizationId });
  return { items: (await withActorRefs(ctx, items.map(servedServiceAccount))).map((item) => ({ ...item, role: organizationRole(item) })), total };
}

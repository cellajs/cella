// review:unreviewed

import type { OrgContext, UserContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { organizationRole } from '#/modules/service-accounts/helpers/organization-role';
import { findServiceAccountsPage } from '#/modules/service-accounts/service-accounts-queries';
import type { ServiceAccountListQuery } from '#/modules/service-accounts/service-accounts-schema';
import { getValidChannel } from '#/permissions/get-valid-channel';
import type { PageSlice } from '#/utils/list-page';

/** A page of the organization's service accounts, for a caller who may update the organization. */
export async function listServiceAccountsOp(ctx: UserContext & OrgContext, { q }: ServiceAccountListQuery, { offset, limit }: PageSlice) {
  await getValidChannel(ctx, ctx.var.organizationId, 'organization', 'update');
  const { items, total } = await findServiceAccountsPage(ctx, { q, offset, limit, organizationId: ctx.var.organizationId });
  return { items: (await withActorRefs(ctx, items)).map((item) => ({ ...item, role: organizationRole(item) })), total };
}

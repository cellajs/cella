// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { memberCountReads } from '#/modules/memberships/helpers/member-counts';
import { membershipShownTo } from '#/modules/memberships/helpers/select';
import { findMembersPage } from '#/modules/memberships/memberships-queries';
import type { memberListQuerySchema } from '#/modules/memberships/memberships-schema';
import { accessFrom } from '#/permissions/access';
import { administeredOrganizationIds } from '#/permissions/administered-organizations';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { requirePeopleRead } from '#/permissions/visible-people';
import type { PageWindow } from '#/utils/list-page';

type GetMembersInput = z.infer<typeof memberListQuerySchema>;

/**
 * A page of a channel's members, each membership as the caller sees it; `counts` cover only rows the caller may list.
 * @throws AppError 403 `forbidden` (`entityType: 'user'`) when the caller's roles do not read the channel's people.
 */
export async function getMembersOp(ctx: UserContext & OrgContext, input: GetMembersInput, { offset, limit }: PageWindow) {
  const { include, orderBy, channelId, channelType, q, role, userIds } = input;
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'read');
  requirePeopleRead(ctx, channelType, entity);

  const includeCounts = include.includes('counts');
  // Organization admins only: shown to any other member, the list would name the accounts without a second factor.
  const includeMfa = include.includes('mfa') && administeredOrganizationIds(ctx, [ctx.var.organization.id]).length > 0;
  const listOpts = {
    ...orderBy,
    channelType,
    q,
    role,
    userIds,
    offset,
    limit,
    organizationId: ctx.var.organization.id,
    channel: entity,
    access: accessFrom(ctx),
    countReads: memberCountReads(ctx),
    includeCounts,
    includeMfa,
  };

  // Counts and the `lastPostedAt` sort read RLS-guarded product tables: on the bare `baseDb` they read empty.
  const { items, total } =
    includeCounts || orderBy.sort === 'lastPostedAt'
      ? await tenantRead(ctx, (readCtx) => findMembersPage(readCtx, listOpts))
      : await findMembersPage(ctx, listOpts);

  const membersShown = items.map((item) => ({ ...item, membership: membershipShownTo(item.membership, ctx.var.user.id) }));
  return { items: membersShown, total };
}

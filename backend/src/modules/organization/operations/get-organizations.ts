import type { z } from '@hono/zod-openapi';
import { checkAccess, hierarchy, peopleToCheck } from 'shared';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { readChannelCounts } from '#/modules/entities/entities-queries';
import type { countsReadableBy } from '#/modules/entities/helpers/channel-counts';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { toMembershipBase } from '#/modules/memberships/helpers/select';
import { findMemberPreviewsByChannels, findOrganizationIdsWhereSeen } from '#/modules/memberships/memberships-queries';
import { findListedOrganizations } from '#/modules/organization/organization-queries';
import type { organizationListQuerySchema } from '#/modules/organization/organization-schema';
import { listedTenantKinds } from '#/modules/tenants/tenant-restrictions';
import { accessFrom } from '#/permissions/access';
import type { UserMinimalBase } from '#/schemas/minimal-base';
import type { PageWindow } from '#/utils/list-page';

/**
 * A page of readable organizations, the caller's or `memberUserId`'s; a system admin without `memberUserId` lists all.
 * `include=members` previews admins only of organizations whose people the caller reads.
 * @throws 403 `forbidden` when `role` or `excludeHidden` filters another user's list.
 * @throws 403 `forbidden` (`entityType: 'user'`) for a user the caller sees nowhere, missing and unseen alike.
 */
export async function getOrganizationsOp(ctx: UserContext, input: z.infer<typeof organizationListQuerySchema>, page: PageWindow) {
  const { user, memberships } = ctx.var;
  const { q, orderBy, memberUserId, role, excludeHidden, include, kind } = input;
  const { sort, order } = orderBy;

  const entityType = 'organization';
  const acrossTenants = ctx.var.isSystemAdmin && !memberUserId;

  const ofAnotherUser = !!memberUserId && memberUserId !== user.id;
  // Another user's organizations are listed only where the caller sees that user, unless the caller is a system admin.
  const whereCallerSeesUser =
    ofAnotherUser && !ctx.var.isSystemAdmin ? await findOrganizationIdsWhereSeen(ctx, { userId: memberUserId, access: accessFrom(ctx) }) : undefined;
  // The same 403 for a missing user and an unseen one: the answer never tells whether a user exists.
  if (whereCallerSeesUser?.length === 0) throw new AppError(403, 'forbidden', 'warn', { entityType: 'user' });

  // Another user's roles and hidden memberships are theirs alone: filtering by them is refused, never ignored.
  if (ofAnotherUser && (role || excludeHidden)) {
    throw new AppError(403, 'forbidden', 'warn', { entityType: 'organization', meta: { reason: 'other_user_membership' } });
  }
  // The caller's own list comes from `memberships`: only those in tenants that serve the caller now.
  const ownOrganizationIds =
    acrossTenants || ofAnotherUser
      ? undefined
      : memberships
          .filter(
            (membership) => membership.channelType === entityType && (!role || membership.role === role) && !(excludeHidden && membership.hidden),
          )
          .map(({ channelId }) => channelId);

  const includeCounts = include.includes('counts');
  const includeMembership = include.includes('membership');
  const includeMembers = include.includes('members');

  const { items: organizations, total } = await findListedOrganizations(
    ctx,
    {
      acrossTenants,
      memberUserId: ofAnotherUser ? memberUserId : undefined,
      organizationIds: whereCallerSeesUser ?? ownOrganizationIds,
      menuUserId: user.id,
      q,
      sort: ofAnotherUser && sort === 'displayOrder' ? ('name' as const) : sort,
      order,
      // The kind filter applies only across tenants: a member's own list holds every organization they belong to.
      tenantKinds: acrossTenants ? (kind.length ? kind : listedTenantKinds()) : undefined,
    },
    page,
  );

  const access = accessFrom(ctx);
  const counts = includeCounts ? await readChannelCounts(ctx, entityType, organizations) : null;
  const memberPreviews = includeMembers
    ? await findMemberPreviewsByChannels(ctx, {
        channelType: entityType,
        channelIds: organizations.filter((org) => checkAccess(access, 'read', peopleToCheck(entityType, org)).allowed).map((org) => org.id),
        role: hierarchy.getMostPrivilegedRole(entityType),
        limit: 3,
      })
    : null;

  const items = organizations.map((org) => {
    const included: { membership?: MembershipBaseModel; counts?: ReturnType<typeof countsReadableBy>; members?: UserMinimalBase[] } = {};

    if (includeMembership) {
      const membership = memberships.find((candidate) => candidate.channelType === entityType && candidate.organizationId === org.id);
      if (membership) included.membership = toMembershipBase(membership);
    }

    const orgCounts = counts?.get(org.id);
    if (orgCounts) included.counts = orgCounts;

    if (memberPreviews) included.members = memberPreviews.get(org.id) ?? [];

    return { ...org, included };
  });

  return { items: await withActorRefs(ctx, items), total };
}

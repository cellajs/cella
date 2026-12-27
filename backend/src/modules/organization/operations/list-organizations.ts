// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { UserContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { findChannelListIncluded, resolveChannelListFilters } from '#/modules/entities/operations/channel-list';
import { withOrganizationDefaults } from '#/modules/organization/helpers/organization-defaults';
import { findListedOrganizations } from '#/modules/organization/organization-queries';
import type { organizationListQuerySchema } from '#/modules/organization/organization-schema';
import type { PageSlice } from '#/utils/list-page';

/**
 * A page of readable organizations, the caller's or `memberUserId`'s, narrowed to an exact `slug` when set,
 * each with the `included` parts `include` asks for.
 * @throws The rejections of `resolveChannelListFilters`.
 */
export async function listOrganizationsOp(ctx: UserContext, input: z.infer<typeof organizationListQuerySchema>, page: PageSlice) {
  const { q, slug, orderBy, include } = input;

  const filters = await resolveChannelListFilters(ctx, 'organization', input);
  const { items: organizations, total } = await findListedOrganizations(
    ctx,
    { ...filters, q, slug, field: orderBy.field, direction: orderBy.direction },
    page,
  );

  const [withRefs, included] = await Promise.all([
    withActorRefs(ctx, organizations.map(withOrganizationDefaults)),
    findChannelListIncluded(ctx, 'organization', organizations, include),
  ]);
  return { items: withRefs.map((organization, index) => ({ ...organization, included: included[index] })), total };
}

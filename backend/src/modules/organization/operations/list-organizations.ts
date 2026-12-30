// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { UserContext } from '#/core/context';
import { resolveChannelListFilters } from '#/modules/entities/operations/channel-list';
import { toListedChannelResponses } from '#/modules/entities/operations/to-channel-response';
import { withOrganizationDefaults } from '#/modules/organization/helpers/organization-defaults';
import { findOrganizationsPage } from '#/modules/organization/organization-queries';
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
  const { items: organizations, total } = await findOrganizationsPage(
    ctx,
    { ...filters, q, slug, field: orderBy.field, direction: orderBy.direction },
    page,
  );

  return { items: await toListedChannelResponses(ctx, 'organization', organizations.map(withOrganizationDefaults), include), total };
}

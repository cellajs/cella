// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import { findOrganizationLtiContexts } from '#/modules/auth/flows/lti/lti-contexts-queries';
import type { listLtiContextsQuerySchema } from '#/modules/auth/flows/lti/lti-schema';
import { getValidChannel } from '#/permissions/get-valid-channel';
import type { PageSlice } from '#/utils/list-page';

/** A page of the organization's LTI contexts with how their last member import ran. */
export async function getLtiContextsOp(
  ctx: UserContext & OrgContext,
  { connectionId, channelId, orderBy }: z.infer<typeof listLtiContextsQuerySchema>,
  page: PageSlice,
) {
  await getValidChannel(ctx, ctx.var.organizationId, 'organization', 'update');
  const { items, total } = await findOrganizationLtiContexts(ctx, {
    tenantId: ctx.var.tenantId,
    organizationId: ctx.var.organizationId,
    connectionId,
    channelId,
    direction: orderBy.direction,
    ...page,
  });
  const contexts = items.map(({ context, channel }) => ({
    id: context.id,
    connectionId: context.connectionId,
    contextId: context.contextId,
    label: context.label,
    title: context.title,
    channel,
    membershipsUrl: context.membershipsUrl,
    importRanAt: context.importRanAt,
    importFoundCount: context.importFoundCount,
    importIssue: context.importIssue,
    createdAt: context.createdAt,
  }));
  return { items: contexts, total };
}

// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import { findOrganizationLtiContexts } from '#/modules/auth/flows/lti/lti-contexts-queries';
import type { listLtiContextsQuerySchema } from '#/modules/auth/flows/lti/lti-schema';
import { getValidChannel } from '#/permissions/get-valid-channel';
import type { PageSlice } from '#/utils/list-page';

/** A page of the organization's LTI contexts with how their last member import ran. */
export async function listLtiContextsOp(
  ctx: UserContext & OrgContext,
  { connectionId, channelId, hasImportIssue, orderBy }: z.infer<typeof listLtiContextsQuerySchema>,
  page: PageSlice,
) {
  await getValidChannel(ctx, ctx.var.organizationId, 'organization', 'update');
  return findOrganizationLtiContexts(ctx, {
    organizationId: ctx.var.organizationId,
    connectionId,
    channelId,
    hasImportIssue,
    direction: orderBy.direction,
    ...page,
  });
}

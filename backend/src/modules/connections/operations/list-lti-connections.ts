// review:unreviewed

import type { OrgContext, UserContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { findConnectionsByTenant } from '#/modules/connections/connections-queries';
import { getValidChannel } from '#/permissions/get-valid-channel';

/** The LTI connections of the organization. */
export async function listLtiConnectionsOp(ctx: UserContext & OrgContext) {
  await getValidChannel(ctx, ctx.var.organizationId, 'organization', 'update');
  return withActorRefs(ctx, await findConnectionsByTenant(ctx, { organizationId: ctx.var.organizationId, kind: 'lti' }));
}

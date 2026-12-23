// review:unreviewed

import type { OrgContext, UserContext } from '#/core/context';
import { deleteConnectionOp } from '#/modules/connections/operations/delete-connection';
import { getValidChannel } from '#/permissions/get-valid-channel';

/**
 * Removes an LTI connection of the organization.
 * @throws AppError 404 `not_found`, also for an SSO connection.
 */
export async function deleteLtiConnectionOp(ctx: UserContext & OrgContext, id: string) {
  await getValidChannel(ctx, ctx.var.organizationId, 'organization', 'update');
  await deleteConnectionOp(ctx, { id, organizationId: ctx.var.organizationId, kind: 'lti' });
}

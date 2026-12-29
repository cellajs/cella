// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { OrgContext, UserContext } from '#/core/context';
import { servedRow } from '#/db/utils/served-columns';
import { requireStepUp } from '#/modules/auth/core/step-up/operations/find-step-up';
import { withLtiContextCounts } from '#/modules/auth/flows/lti/connections/operations/list-lti-connections';
import type { updateLtiConnectionBodySchema } from '#/modules/auth/flows/lti/lti-schema';
import { connectionsTable } from '#/modules/connections/connections-db';
import { findConnectionById, updateConnection } from '#/modules/connections/connections-queries';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';

/**
 * Disables or re-enables an LTI connection; re-enabling asks the step-up of a new registration link because it gives the platform its access back.
 * @throws AppError 404 `not_found`, also for an SSO connection or a registration that has not finished.
 */
export async function updateLtiConnectionOp(ctx: UserContext & OrgContext, id: string, { status }: z.infer<typeof updateLtiConnectionBodySchema>) {
  const { organizationId, user } = ctx.var;
  await getValidChannel(ctx, organizationId, 'organization', 'update');
  const notFound = () => new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });

  const existing = await findConnectionById(ctx, { id, organizationId });
  if (existing?.kind !== 'lti' || existing.status === 'pending') throw notFound();

  let saved = servedRow(connectionsTable, existing);
  if (existing.status !== status) {
    if (status === 'active') await requireStepUp(ctx, 'factor');
    const updated = await updateConnection(ctx, { id, organizationId, values: { status }, by: user.id });
    // The connection was deleted while this request ran.
    if (!updated) throw notFound();
    saved = updated;
    log.info('LTI connection updated', { connectionId: id, organizationId, status });
  }

  const [response] = await withLtiContextCounts(ctx, organizationId, [saved]);
  return response;
}

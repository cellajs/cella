// review status:unreviewed

import { appConfig } from 'shared';
import type { OrgContext, UserContext } from '#/core/context';
import { issueHandoffToken } from '#/modules/auth/core';
import { requireLtiConnectionQuota } from '#/modules/connections/operations/require-lti-connection-quota';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';

/**
 * Creates a one-use LTI registration link for the organization's tenant, answered once and stored only as a hash.
 * @throws AppError 403 `lti_connection_limit` while the tenant holds its quota of LTI connections.
 */
export async function createLtiRegistrationLinkOp(ctx: UserContext & OrgContext) {
  const { tenantId, organizationId } = ctx.var;
  await getValidChannel(ctx, organizationId, 'organization', 'update');
  await requireLtiConnectionQuota(ctx, ctx.var.tenant);

  const { rawToken, expiresAt } = await issueHandoffToken(ctx, { kind: 'lti-registration', tenantId, createdBy: ctx.var.user.id });

  log.info('LTI registration link created', { tenantId, organizationId });
  return { url: `${appConfig.apiAuthUrl}/lti/register?link=${rawToken}`, expiresAt };
}

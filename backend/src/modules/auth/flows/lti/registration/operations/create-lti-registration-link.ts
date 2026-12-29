// review:unreviewed

import type { OrgContext, UserContext } from '#/core/context';
import { issueHandoffToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { ltiRegistrationUrl } from '#/modules/auth/flows/lti/lti-urls';
import { requireLtiConnectionQuota } from '#/modules/connections/operations/require-lti-connection-quota';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';

/**
 * Creates a one-use LTI registration link for the organization, returned once and stored only as a hash.
 * @throws AppError 403 `lti_connection_limit_reached` while the tenant holds its quota of LTI connections.
 */
export async function createLtiRegistrationLinkOp(ctx: UserContext & OrgContext) {
  const { organizationId } = ctx.var;
  await getValidChannel(ctx, organizationId, 'organization', 'update');
  await requireLtiConnectionQuota(ctx, ctx.var.tenant);

  const { rawToken, expiresAt } = await issueHandoffToken(ctx, { kind: 'lti-registration', organizationId, createdBy: ctx.var.user.id });

  log.info('LTI registration link created', { organizationId });
  return { url: ltiRegistrationUrl(rawToken), expiresAt };
}

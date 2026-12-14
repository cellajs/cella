// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import { issueHandoffToken } from '#/modules/auth/core';
import { ltiIssuerUrl } from '#/modules/lti-platform/helpers/platform-offer';
import type { startLtiToolRegistrationBodySchema } from '#/modules/lti-platform/lti-platform-schema';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';

/**
 * Starts an LTI tool's Dynamic Registration; its one-use token is answered once and stored only as a hash.
 * The registration it admits is private to the tenant and waits for an admin's approval.
 */
export async function startLtiToolRegistrationOp(
  ctx: UserContext & OrgContext,
  { registrationUrl }: z.infer<typeof startLtiToolRegistrationBodySchema>,
) {
  const { tenantId, organizationId } = ctx.var;
  await getValidChannel(ctx, organizationId, 'organization', 'update');

  const { rawToken, expiresAt } = await issueHandoffToken(ctx, { kind: 'lti-tool-registration', tenantId, createdBy: ctx.var.user.id });

  const url = new URL(registrationUrl);
  url.searchParams.set('openid_configuration', ltiIssuerUrl('configuration'));
  url.searchParams.set('registration_token', rawToken);

  log.info('LTI tool registration started', { tenantId, organizationId });
  return { url: url.href, expiresAt };
}

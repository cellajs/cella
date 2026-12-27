// review:unreviewed

import { AppError } from '#/core/app-error';
import type { DbContext } from '#/core/context';
import { findInvitationToken } from '#/modules/auth/core/tokens/tokens-queries';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { findPendingInvitation } from '#/modules/memberships/invitations-queries';
import { emailWithinCaps } from '#/modules/memberships/operations/email-invitations';
import { findOrganizationById } from '#/modules/organization/organization-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRejection } from '#/modules/tenants/tenant-serving';

/** Re-sends the invitation an expired link's token identifies; the response never shows whether an email went out. */
export async function resendInvitationWithTokenOp(ctx: DbContext, tokenId: string): Promise<void> {
  const token = await findInvitationToken(ctx, { id: tokenId });
  if (!token?.invitationId) return;

  const invitation = await findPendingInvitation(ctx, { id: token.invitationId });
  if (!invitation) return;

  const [tenant, organization, channel] = await Promise.all([
    loadTenant(invitation.organizationId),
    findOrganizationById(ctx, { id: invitation.organizationId }),
    resolveEntity(ctx, { entityType: invitation.channelType, identifier: invitation.channelId, organizationId: invitation.organizationId }),
  ]);
  if (!tenant || tenantRejection(tenant) || !organization || !channel) return;

  const tenantCtx = { var: { db: ctx.var.db, organizationId: invitation.organizationId, tenant } };
  await emailWithinCaps(tenantCtx, { invitations: [invitation], organization }).catch((err) => {
    if (!(err instanceof AppError) || err.type !== 'invitation_limit_reached') throw err;
  });
}

import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { issueToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { findInvitationToken, type TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { findPendingInvitation } from '#/modules/memberships/invitations-queries';
import { dropLapsedInvitations } from '#/modules/memberships/operations/drop-lapsed-invitations';
import { emailWithinCaps } from '#/modules/memberships/operations/email-invitations';
import { sendSystemInviteEmails } from '#/modules/memberships/operations/send-invitation-emails';
import { stampWaitlistRequestEmailed } from '#/modules/requests/requests-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusal } from '#/modules/tenants/tenant-serving';
import { findUserByEmail, findUserById } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

/** Re-sends the invitation an expired link's token names; the answer never shows whether an email went out. */
export async function resendInvitationByTokenOp(ctx: DbContext, tokenId: string): Promise<void> {
  const token = await findInvitationToken(ctx, { id: tokenId });
  if (!token) return;
  if (!token.invitationId) return resendSystemInvitation(ctx, token);

  const invitation = await findPendingInvitation(ctx, { id: token.invitationId });
  if (!invitation) return;

  const [tenant, organization, channel] = await Promise.all([
    loadTenant(invitation.tenantId),
    resolveEntity(ctx, { entityType: 'organization', identifier: invitation.organizationId, tenantId: invitation.tenantId }),
    resolveEntity(ctx, { entityType: invitation.channelType, identifier: invitation.channelId, tenantId: invitation.tenantId }),
  ]);
  if (!tenant || tenantRefusal(tenant) || !organization || !channel) return;
  if (!(await dropLapsedInvitations(ctx, [{ invitation, channel }])).length) return;

  const tenantCtx = { var: { db: ctx.var.db, tenantId: tenant.id, tenant } };
  await emailWithinCaps(tenantCtx, { invitations: [invitation], organization }).catch((err) => {
    if (!(err instanceof AppError) || err.type !== 'invitation_limit_reached') throw err;
  });
}

/** One fresh link replaces every invitation token of the address outside a membership invitation. */
async function resendSystemInvitation(ctx: DbContext, oldToken: TokenModel) {
  const { email, createdBy } = oldToken;
  if (await findUserByEmail(ctx, { email })) return;

  const reissued = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };

    // The token's row lock makes a concurrent resend wait for this transaction.
    const anchor = await findInvitationToken(txCtx, { id: oldToken.id, forUpdate: true });
    if (!anchor) return null;

    const issued = await issueToken(txCtx, { kind: 'invitation', email, createdBy });
    await stampWaitlistRequestEmailed(txCtx, { email });
    return issued;
  });
  if (!reissued) return;

  // Replies reach the inviter; an email without a sender reads as a system invite.
  const sender = createdBy ? await findUserById(ctx, { id: createdBy }) : undefined;
  await sendSystemInviteEmails(ctx, { sender, invited: [{ email, rawToken: reissued.rawToken }] });
  log.info('System invitation has been resent', { tokenId: reissued.token.id });
}

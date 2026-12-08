import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { issueToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { findInvitationToken, type TokenRecord } from '#/modules/auth/core/tokens/tokens-queries';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { findPendingInvitation } from '#/modules/memberships/invitations-queries';
import { dropLapsedInvitations } from '#/modules/memberships/operations/drop-lapsed-invitations';
import { mailWithinCaps } from '#/modules/memberships/operations/mail-invitations';
import { sendInvitationMails } from '#/modules/memberships/operations/send-invitation-mails';
import { stampWaitlistRequestMailed } from '#/modules/requests/requests-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusal } from '#/modules/tenants/tenant-serving';
import { findUserByEmail, findUserById } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

/**
 * Re-sends the invitation one of its token ids names, for an invitee whose link expired; the id comes from that link,
 * so nothing else is asked. A pending membership invitation goes out as its inviter's resend does, within its tenant's
 * caps and in its organization's language, and one whose sender may no longer send it lapses as at its accept; a held
 * one has no link to name it. A system invitation whose address no account holds gets one fresh link. Every id gets
 * the same answer: anything else sends nothing, and neither does a tenant past its day or one the tenant guard would
 * refuse.
 */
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
  await mailWithinCaps(tenantCtx, { invitations: [invitation], organization }).catch((err) => {
    if (!(err instanceof AppError) || err.type !== 'invitation_limit_reached') throw err;
  });
}

/** A system invitation is every invitation token of its address outside a membership invitation: one fresh link replaces them all. */
async function resendSystemInvitation(ctx: DbContext, oldToken: TokenRecord) {
  const { email, createdBy } = oldToken;
  if (await findUserByEmail(ctx, { email })) return;

  const reissued = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };

    // The locked token is the invitation's anchor: a concurrent resend waits for this one.
    const anchor = await findInvitationToken(txCtx, { id: oldToken.id, forUpdate: true });
    if (!anchor) return null;

    const issued = await issueToken(txCtx, { kind: 'invitation', email, createdBy });
    await stampWaitlistRequestMailed(txCtx, { email });
    return issued;
  });
  if (!reissued) return;

  // Replies reach the inviter, as on the first invitation; without one it reads as a system invite.
  const sender = createdBy ? await findUserById(ctx, { id: createdBy }) : undefined;
  await sendInvitationMails(ctx, { sender, invited: [{ email, rawToken: reissued.rawToken }] });
  log.info('System invitation has been resent', { tokenId: reissued.token.id });
}

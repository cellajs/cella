// review:unreviewed

import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { mailer } from '#/lib/mailer';
import { issueToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { tokenLinkUrl } from '#/modules/auth/core/tokens/token-policies';
import type { TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { findPendingInvitation } from '#/modules/memberships/invitations-queries';
import { findUserByEmail, isProvenAccount } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';
import { invitationAddressEmail } from '../../../../../../emails';
import { nameInEmail } from '../../../../../../emails/shared-texts';

/**
 * Emails the invited address a new invitation link for the signed-in account; every older link stops working.
 * @throws AppError 403 `anonymous_account` for an account without a proven address, which collects no invitation.
 * @throws AppError 409 `user_mismatch` for a token issued for another account or an address another account holds.
 * @throws AppError 400 `invalid_request` when the account holds the address already.
 * @throws AppError 404 `not_found` for an invitation no longer pending.
 */
export async function confirmInvitationAddressOp(ctx: UserContext, token: TokenModel) {
  const { invitationId, email, userId, createdBy } = token;
  if (!invitationId) throw new AppError(400, 'invalid_request', 'warn');

  const user = ctx.var.user;
  if (userId && userId !== user.id) throw new AppError(409, 'user_mismatch', 'warn');
  if (!(await isProvenAccount(ctx, { userId: user.id }))) throw new AppError(403, 'anonymous_account', 'warn', { meta: { resource: 'invitation' } });

  const holder = await findUserByEmail(ctx, { email });
  if (holder) throw holder.id === user.id ? new AppError(400, 'invalid_request', 'warn') : new AppError(409, 'user_mismatch', 'warn');

  const reissued = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };

    // The row lock makes a concurrent accept, decline or resend of the invitation wait for this transaction.
    const invitation = await findPendingInvitation(txCtx, { id: invitationId, forUpdate: true });
    if (!invitation) return null;

    const entity = await resolveEntity(txCtx, {
      entityType: invitation.channelType,
      identifier: invitation.channelId,
      organizationId: invitation.organizationId,
    });
    if (!entity) return null;

    const { token: newToken, rawToken } = await issueToken(txCtx, { kind: 'invitation', email, userId: user.id, invitationId, createdBy });
    return { entityName: entity.name, tokenId: newToken.id, rawToken };
  });

  if (!reissued) throw new AppError(404, 'not_found', 'warn');

  const statics = {
    entityName: nameInEmail(reissued.entityName),
    accountEmail: user.email,
    confirmUrl: tokenLinkUrl('invitation', reissued.rawToken),
  };
  mailer
    .sendEmails(invitationAddressEmail, statics, [{ email, lng: user.languageCode }])
    .catch((err) => log.error('Failed to send invitation address confirmation', { err }));

  log.info('Invitation address confirmation sent', { invitationId, tokenId: reissued.tokenId });
}

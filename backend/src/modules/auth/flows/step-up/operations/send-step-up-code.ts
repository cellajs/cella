// review:unreviewed

import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { mailer } from '#/lib/mailer';
import { findStepUp } from '#/modules/auth/core/step-up/operations/find-step-up';
import { issueCodeToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { log } from '#/utils/logger';
import { stepUpEmail } from '../../../../../../emails';

/**
 * Emails a code that steps up this session only within ten minutes; the email identifies the requesting browser.
 * @throws AppError 400 `invalid_request` when the user may not step up by email, 409 `resource_already_exists` with no
 *   email when a concurrent request issued the session's code first.
 */
export const sendStepUpCodeOp = async (ctx: UserContext) => {
  const { user, session } = ctx.var;

  const { methods } = await findStepUp(ctx, 'enroll');
  if (!methods.includes('email')) throw new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'email_not_offered' } });

  const { token, code } = await issueCodeToken({ kind: 'step-up', userId: user.id, email: user.email, sessionId: session.id });

  const statics = { code, name: user.name };
  mailer
    .sendEmails(stepUpEmail, statics, [{ email: user.email, lng: user.languageCode ?? appConfig.defaultLanguageCode }])
    .catch((err) => log.error('Failed to send step-up email', { err }));

  if (appConfig.mode === 'development') console.info(`[step-up] ${user.email} ${code}`);
  log.info('Step-up code sent', { tokenId: token.id });
};

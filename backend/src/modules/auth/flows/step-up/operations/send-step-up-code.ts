import type { Context } from 'hono';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { mailer } from '#/lib/mailer';
import { readStepUp } from '#/modules/auth/core/step-up/operations/read-step-up';
import { issueCodeToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { log } from '#/utils/logger';
import { stepUpEmail } from '../../../../../../emails';

/**
 * Emails a code that steps up this session only, within ten minutes; the email names the browser that asked.
 * @throws AppError 400 `invalid_request` when the user may not step up by email, 409 `resource_already_exists` with no
 *   email when a concurrent request issued the session's code first.
 */
export const sendStepUpCodeOp = async (ctx: Context<Env>) => {
  const { user, session } = ctx.var;

  const { methods } = await readStepUp(ctx, 'enroll');
  if (!methods.includes('email')) throw new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'email_not_offered' } });

  const { token, code } = await issueCodeToken({ kind: 'step-up', userId: user.id, email: user.email, sessionId: session.id });

  const statics = { code, name: user.name };
  mailer
    .sendEmails(stepUpEmail, statics, [{ email: user.email, lng: user.languageCode ?? appConfig.defaultLanguageCode }])
    .catch((err) => log.error('Failed to send step-up email', { err }));

  if (appConfig.mode === 'development') console.info(`[step-up] ${user.email} ${code}`);
  log.info('Step-up code sent', { tokenId: token.id });
};

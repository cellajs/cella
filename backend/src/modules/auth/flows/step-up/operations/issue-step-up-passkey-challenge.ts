// review:unreviewed

import type { RequestContext, UserContext } from '#/core/context';
import { issuePasskeyChallenge } from '#/modules/auth/flows/passkeys/operations/passkey-challenges';

/** Issues a passkey challenge for this account and for step-up only: a sign-in or MFA challenge is never accepted as step-up proof. */
export const issueStepUpPasskeyChallengeOp = (ctx: RequestContext & UserContext) =>
  issuePasskeyChallenge(ctx, { purpose: 'step-up', userId: ctx.var.user.id });

// review:unreviewed

import { xMiddleware } from '#/core/x-middleware';
import { requireStepUp, type StepUpTier, stepUpWindow } from '#/modules/auth/core';

const stepUpMinutes = stepUpWindow.seconds() / 60;

/** Runs after `userGuard`; refuses with 403 `step_up_required`, naming what the user can offer for `tier`. */
const stepUpTierGuard = (tier: StepUpTier, functionName: string, name: string, description: string) =>
  xMiddleware({ functionName, type: 'x-guard', errors: [403], requires: ['session'], name, description }, async (ctx, next) => {
    await requireStepUp(ctx, tier);
    await next();
  });

/** For changing or ending the account: factor deletes, MFA and account deletion. */
export const stepUpGuard = stepUpTierGuard(
  'account',
  'stepUpGuard',
  'Step-up',
  `The user confirms it's them on this session in the last ${stepUpMinutes} minutes: with a passkey or TOTP code if they have one, otherwise a fresh sign-in or an emailed code.`,
);

/** For connecting an institution account, a new way to sign in. */
export const stepUpCodeGuard = stepUpTierGuard(
  'code',
  'stepUpCodeGuard',
  'Step-up: factor or code',
  `The user confirms it's them on this session in the last ${stepUpMinutes} minutes: with a passkey or TOTP code if they have one, otherwise an emailed code. Without a second factor, a fresh sign-in is not enough.`,
);

/** For actions that hand out lasting access: minting an API key, creating or re-enabling a service account. */
export const stepUpFactorGuard = stepUpTierGuard(
  'factor',
  'stepUpFactorGuard',
  'Step-up: second factor',
  `The user confirms it's them in the last ${stepUpMinutes} minutes with a passkey or TOTP code, or an SSO sign-in where the institution confirmed MFA. Someone without a second factor sets one up first. A system administrator proves their own passkey or TOTP.`,
);

/** For setting up a second factor: a passkey or an authenticator app. */
export const stepUpEnrollGuard = stepUpTierGuard(
  'enroll',
  'stepUpEnrollGuard',
  'Step-up: new factor',
  `The user confirms it's them on this session in the last ${stepUpMinutes} minutes: with a passkey or TOTP code if they have one, otherwise a fresh sign-in or an emailed code. Someone who lost their factor can also use an emailed code while MFA is off. A system administrator proves a factor they hold, and sets up their first with an emailed code.`,
);

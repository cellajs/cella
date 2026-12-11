// review status:unreviewed

import { type GetStepUpData, getStepUp } from 'sdk';
import { retryAfterStepUp, type StepUpMethod } from '~/modules/auth/step-up-retry';

let pending: Promise<void> | null = null;

/** Imported on first use to keep UI out of query modules; concurrent step-ups share one open dialog. */
const openStepUpDialog = (methods: StepUpMethod[]) => {
  pending ??= import('~/modules/auth/step-up-dialog')
    .then((module) => module.openStepUpDialog(methods))
    .finally(() => {
      pending = null;
    });
  return pending;
};

/** `retryAfterStepUp` through the re-auth dialog; dismissing it fails the action with `StepUpDismissedError`. */
export const withStepUp = <T>(action: () => Promise<T>) => retryAfterStepUp(action, openStepUpDialog);

/** Steps up for `tier` before a ceremony or a form opens: the user proves it's them once, up front. */
export const ensureStepUp = async (tier: NonNullable<NonNullable<GetStepUpData['query']>['tier']>) => {
  const { steppedUp, methods } = await getStepUp({ query: { tier } });
  if (!steppedUp) await openStepUpDialog(methods);
};

// review:unreviewed

import { type GetStepUpData, getStepUp } from 'sdk';
import { retryAfterStepUp, type StepUpMethod } from '~/modules/auth/step-up/step-up-retry';

let pending: Promise<void> | null = null;

/** `retryAfterStepUp` through the re-auth dialog; dismissing it fails the request with `StepUpDismissedError`. */
export const withStepUp = <T>(request: () => Promise<T>) => retryAfterStepUp(request, openStepUpDialog);

/** Imported on first use to keep UI out of query modules; concurrent step-ups share one open dialog. */
function openStepUpDialog(methods: StepUpMethod[]) {
  pending ??= import('~/modules/auth/step-up/step-up-dialog')
    .then((module) => module.openStepUpDialog(methods))
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Steps up for `kind` before a ceremony or a form opens: the user proves it's them once, up front. */
export async function ensureStepUp(kind: NonNullable<NonNullable<GetStepUpData['query']>['kind']>) {
  const { steppedUp, methods } = await getStepUp({ query: { kind } });
  if (!steppedUp) await openStepUpDialog(methods);
}

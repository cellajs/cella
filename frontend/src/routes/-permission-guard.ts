// review:reviewed by:flipvanhaaren (2026-12-14, 65bb15c4)

import { redirect } from '@tanstack/react-router';
import { appConfig } from 'shared';
import { ensureStepUp } from '~/modules/auth/step-up/step-up';
import { StepUpDismissedError } from '~/modules/auth/step-up/step-up-retry';
import { userStore } from '~/modules/user/user-store';

// Nav gating only hides links: this guard repeats its check in `beforeLoad`, and the backend enforces.

export function requireSystemAdmin(): void {
  if (userStore.getState().isSystemAdmin) return;
  throw redirect({ to: appConfig.defaultRedirectPath, replace: true });
}

/** Opens the step-up dialog unless this session proved a second factor; a page whose check fails shows its own errors. */
export async function requireSystemStepUp(): Promise<void> {
  try {
    await ensureStepUp('system');
  } catch (error) {
    if (error instanceof StepUpDismissedError) throw redirect({ to: appConfig.defaultRedirectPath, replace: true });
  }
}

// review:flipvanhaaren status:reviewed (2026-12-14, 65bb15c4)

import { redirect } from '@tanstack/react-router';
import { appConfig } from 'shared';
import { userStore } from '~/modules/user/user-store';

// Nav gating only hides links: this guard repeats its check in `beforeLoad`, and the backend enforces.

export function requireSystemAdmin(): void {
  if (userStore.getState().isSystemAdmin) return;
  throw redirect({ to: appConfig.defaultRedirectPath, replace: true });
}

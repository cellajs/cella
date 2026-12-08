import { checkForUpdate } from '~/utils/app-update';

let staleBundle = false;

/** A service worker that `checkForUpdate` finds raises the reload prompt. */
export function markBundleStale(): void {
  if (staleBundle) return;
  staleBundle = true;
  void checkForUpdate();
}

/** Whether a newer bundle runs beside this one; a stale bundle must stop persisting. */
export const isBundleStale = (): boolean => staleBundle;

/** Test-only. */
export function resetBundleStale(): void {
  staleBundle = false;
}
